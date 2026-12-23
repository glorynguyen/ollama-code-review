import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveAndValidatePath } from '../utils/pathValidation';
import { type ProviderRequestContext, providerRegistry, DEFAULT_MODELS } from '../providers';
import { getOllamaModel } from '../utils';
import {
	CONTEXT_MENTION_DEFS,
	pickWorkspaceFile,
	resolveAtMentions,
	type ResolvedContext,
} from './contextProviders';
import { ConversationManager } from './conversationManager';
import { AgenticChatOrchestrator } from './agenticOrchestrator';
import { toModelLimitChatMessage } from './modelErrorUtils';
import type { ChatMessage, Conversation, WebviewInboundMessage, WebviewOutboundMessage } from './types';
import type { McpClientManager } from '../mcp/mcpClientManager';
import { gatherContextForQuestion } from './contextGatherCommand';
import type { GenerateFn } from './termExtractor';
import { getChatSidebarHtml as getChatSidebarHtmlTemplate } from './sidebarHtml';

interface AIProvider {
	sendMessage(messages: ChatMessage[], onChunk: (chunk: string) => void): Promise<string>;
}

const SUPPORTED_CHAT_COMMANDS = ['/help', '/gather'] as const;

/** Serialisable form of ContextMentionDef passed to the webview. */
interface WebviewMentionDef {
	trigger: string;
	description: string;
}

export class ChatSidebarProvider implements vscode.WebviewViewProvider {
	public static readonly viewType = 'ai-review.chat-sidebar';

	private static instance: ChatSidebarProvider | undefined;

	private view: vscode.WebviewView | undefined;
	private lastInjectedContext = '';
	/** Stores the last completed review text so @review can reference it. */
	private lastReviewText = '';

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly conversationManager: ConversationManager,
		private readonly ragStoragePath: string,
		private readonly mcpManager: McpClientManager,
	) {
		ChatSidebarProvider.instance = this;
	}

	public static getInstance(): ChatSidebarProvider | undefined {
		return ChatSidebarProvider.instance;
	}

	/**
	 * Stores the latest completed review text so `@review` can reference it.
	 * Called by the review panel after each review completes.
	 */
	public setLastReview(text: string): void {
		this.lastReviewText = text;
	}

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [this.extensionUri],
		};
		webviewView.webview.html = this.getHtml(webviewView.webview);

		webviewView.onDidDispose(() => {
			this.view = undefined;
		});

		webviewView.webview.onDidReceiveMessage(async (message: WebviewInboundMessage) => {
			switch (message.type) {
				case 'ready':
					this.hydrate();
					break;
				case 'sendMessage':
					await this.handleUserMessage(message.content);
					break;
				case 'setModel':
					await this.handleModelChange(message.modelId);
					break;
				case 'newConversation':
					this.handleNewConversation();
					break;
				case 'clearHistory':
					this.handleClearHistory();
					break;
				case 'pickFile':
					await this.handlePickFile(message.insertOffset);
					break;
				case 'applyCode':
					await this.handleApplyCode(message.code);
					break;
				case 'insertCode':
					await this.handleInsertCode(message.code);
					break;
				case 'copyCode':
					await this.handleCopyCode(message.code);
					break;
				case 'createFile':
					await this.handleCreateFile(message.code);
					break;
			}
		});
	}

	private async handleApplyCode(code: string): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showWarningMessage('No active editor found to apply code.');
			return;
		}

		const processedCode = this.stripMarkdownFences(code);
		const selection = editor.selection;

		if (selection.isEmpty) {
			// Pass the already processed code directly to the insertion logic
			await this._insertCode(editor, editor.selection.active, processedCode);
			return;
		}

		// Adjust indentation to match the start of the selection
		const indentedCode = this.adjustIndentation(processedCode, editor, selection.start);

		try {
			await editor.edit(editBuilder => {
				editBuilder.replace(selection, indentedCode);
			});
			vscode.window.showInformationMessage('Code applied to selection.');
		} catch (err) {
			vscode.window.showErrorMessage(`Failed to apply code: ${err}`);
		}
	}

	private async handleInsertCode(code: string): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showWarningMessage('No active editor found to insert code.');
			return;
		}

		const processedCode = this.stripMarkdownFences(code);
		await this._insertCode(editor, editor.selection.active, processedCode);
	}

	/** Core insertion logic to avoid redundant processing */
	private async _insertCode(editor: vscode.TextEditor, position: vscode.Position, processedCode: string): Promise<void> {
		const indentedCode = this.adjustIndentation(processedCode, editor, position);

		try {
			await editor.edit(editBuilder => {
				editBuilder.insert(position, indentedCode);
			});
		} catch (err) {
			vscode.window.showErrorMessage(`Failed to insert code: ${err}`);
		}
	}

	/** Strips accidental markdown code fences if the model included them. */
	private stripMarkdownFences(code: string): string {
		// Looks for the first markdown code block, ignoring surrounding text
		const fenceMatch = code.match(/```[\w]*\n([\s\S]*?)```/);
		if (fenceMatch) {
			return fenceMatch[1].trim();
		}
		// Fallback if no markdown fences are found
		return code.trim();
	}

	/** Adjusts the indentation of a code block to match the target line in the editor. */
	private adjustIndentation(code: string, editor: vscode.TextEditor, position: vscode.Position): string {
		const line = editor.document.lineAt(position.line);
		const indentation = line.text.substring(0, line.firstNonWhitespaceCharacterIndex);
		
		const lines = code.split('\n');
		if (lines.length <= 1) {
			return code;
		}

		// Find minimum indentation in the provided code to preserve relative indentation
		let minCodeIndent = Infinity;
		for (let i = 0; i < lines.length; i++) {
			const l = lines[i];
			if (l.trim().length === 0) { continue; }
			const match = l.match(/^\s*/);
			const indentLen = match ? match[0].length : 0;
			if (indentLen < minCodeIndent) {
				minCodeIndent = indentLen;
			}
		}

		if (minCodeIndent === Infinity) { minCodeIndent = 0; }

		return lines.map((l, i) => {
			if (l.trim().length === 0) { return ''; }
			
			// Safety: Ensure we don't slice more than the line's length
			const safeIndent = Math.min(l.length, minCodeIndent);
			const relativeIndent = l.substring(safeIndent);
			
			// DO NOT add base indentation to the very first line.
			// The editor is already positioned correctly (either at start of line + indent, or mid-line).
			if (i === 0) {
				return relativeIndent;
			}
			
			// Add the target line's base indentation to subsequent lines
			return indentation + relativeIndent;
		}).join('\n');
	}

	private async handleCopyCode(code: string): Promise<void> {
		await vscode.env.clipboard.writeText(code);
	}

	private async handleCreateFile(code: string): Promise<void> {
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showErrorMessage('No workspace folder open.');
			return;
		}

		const repoPaths = workspaceFolders.map(f => f.uri.fsPath);
		const fileName = await vscode.window.showInputBox({
			prompt: 'Enter the relative path for the new file',
			placeHolder: 'e.g., src/components/NewComponent.tsx',
			ignoreFocusOut: true,
		});

		if (!fileName) {
			return;
		}

		const validation = await resolveAndValidatePath(fileName, repoPaths);
		if (!validation.valid) {
			vscode.window.showErrorMessage(validation.error);
			return;
		}
		const { resolvedPath } = validation;

		try {
			const processedCode = this.stripMarkdownFences(code);
			await fs.mkdir(path.dirname(resolvedPath), { recursive: true });

			// Confirm before overwriting an existing file
			try {
				await fs.access(resolvedPath);
				const answer = await vscode.window.showWarningMessage(
					`File '${fileName}' already exists. Overwrite?`,
					{ modal: true },
					'Overwrite',
					'Cancel',
				);
				if (answer !== 'Overwrite') {
					return;
				}
			} catch { /* file doesn't exist — proceed */ }

			await fs.writeFile(resolvedPath, processedCode, 'utf-8');

			const doc = await vscode.workspace.openTextDocument(resolvedPath);
			await vscode.window.showTextDocument(doc);
			vscode.window.showInformationMessage(`File created: ${fileName}`);
		} catch (err: any) {
			vscode.window.showErrorMessage(`Failed to create file: ${err?.message || String(err)}`);
		}
	}

	public async handleDiscussReview(context: string): Promise<void> {
		if (!context || !context.trim()) {
			vscode.window.showErrorMessage('No review context provided.');
			return;
		}

		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const activeModel = getOllamaModel(config);
		const conversation = this.conversationManager.createConversation(activeModel, 'Review Discussion');

		const injected: ChatMessage = {
			role: 'system',
			content: `Discuss this review context:\n\n${context}`,
			timestamp: Date.now(),
			model: activeModel,
		};
		this.conversationManager.addMessage(conversation.id, injected);
		this.lastInjectedContext = context;
		// Also make the review available via @review
		this.lastReviewText = context;

		await vscode.commands.executeCommand('ai-review.focusChat');
		this.hydrate();
		this.sendMessageToWebview({ type: 'contextInjected', context });
	}

	public async handleDiscussFinding(context: string, title = 'Finding Follow-up'): Promise<void> {
		if (!context || !context.trim()) {
			vscode.window.showErrorMessage('No finding context provided.');
			return;
		}

		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const activeModel = getOllamaModel(config);
		const conversation = this.conversationManager.createConversation(activeModel, title);

		const injected: ChatMessage = {
			role: 'system',
			content: `Discuss this finding:\n\n${context}`,
			timestamp: Date.now(),
			model: activeModel,
		};
		this.conversationManager.addMessage(conversation.id, injected);
		this.lastInjectedContext = context;

		await vscode.commands.executeCommand('ai-review.focusChat');
		this.hydrate();
		this.sendMessageToWebview({ type: 'contextInjected', context });
	}

	private async handleUserMessage(content: string): Promise<void> {
		const trimmedContent = content.trim();
		if (!trimmedContent) {
			return;
		}

		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const activeModel = getOllamaModel(config);
		const conversation = this.conversationManager.getOrCreateActiveConversation(activeModel);

		const userMessage: ChatMessage = {
			role: 'user',
			content: trimmedContent,
			timestamp: Date.now(),
			model: activeModel,
		};
		this.conversationManager.addMessage(conversation.id, userMessage);
		this.sendMessageToWebview({ type: 'messageAdded', message: userMessage });

		if (trimmedContent === '/help') {
			const helpMessage: ChatMessage = {
				role: 'system',
				content: [
					'**Commands:**',
					'- `/help` — Show this help message.',
					'- `/gather <question>` — Harvest relevant codebase context for a question and copy it to clipboard, ready to paste into Claude, Gemini, or any LLM.',
					'',
					'**@-Context mentions** (type `@` to see suggestions):',
					'- `@file <path>` — Include a workspace file as context.',
					'- `@diff` — Include current staged git changes.',
					'- `@selection` — Include the current editor selection.',
					'- `@review` — Include the most recent AI review.',
					'- `@codebase <query>` — Search indexed code snippets by semantic query.',
					'- `@knowledge` — Include team knowledge base entries.',
					'',
					'*Example:* `@file src/auth.ts explain the token validation logic`',
					'*Example:* `/gather What is the billboard split screen feature?`',
				].join('\n'),
				timestamp: Date.now(),
				model: activeModel,
			};
			this.conversationManager.addMessage(conversation.id, helpMessage);
			this.sendMessageToWebview({ type: 'messageAdded', message: helpMessage });
			return;
		}

		if (trimmedContent.startsWith('/gather')) {
			const question = trimmedContent.slice('/gather'.length).trim();

			if (!question) {
				const usageMessage: ChatMessage = {
					role: 'system',
					content: [
						'**Usage:** `/gather <question>`',
						'',
						'Gathers relevant files from your workspace for the question and copies a paste-ready prompt to the clipboard.',
						'',
						'**Example:** `/gather What is the billboard split screen feature?`',
					].join('\n'),
					timestamp: Date.now(),
					model: activeModel,
				};
				this.conversationManager.addMessage(conversation.id, usageMessage);
				this.sendMessageToWebview({ type: 'messageAdded', message: usageMessage });
				return;
			}

			try {
				const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
				const temperature = config.get<number>('temperature', 0);
				const provider = providerRegistry.resolve(activeModel);
				const requestContext: ProviderRequestContext = { config, model: activeModel, endpoint, temperature };
				const generateFn: GenerateFn = (prompt, signal) => provider.generate(prompt, { ...requestContext, signal });

				const result = await vscode.window.withProgress(
					{
						location: vscode.ProgressLocation.Notification,
						title: 'Gathering codebase context…',
						cancellable: true,
					},
					(_progress, token) => gatherContextForQuestion(question, this.ragStoragePath, undefined, generateFn, token),
				);

				await vscode.env.clipboard.writeText(result.formattedPrompt);

				const kChars = Math.round(result.stats.totalChars / 100) / 10;
				const strategySuffix =
					result.stats.strategies.length > 0
						? ` via ${result.stats.strategies.join(' + ')}`
						: '';

				const doneMessage: ChatMessage = {
					role: 'system',
					content: [
						'✅ **Context copied to clipboard!**',
						`${result.stats.filesFound} file(s) · ~${kChars}k chars${strategySuffix}`,
						'',
						'Paste directly into Claude, Gemini, or any LLM — the question and all relevant file contents are included.',
					].join('\n'),
					timestamp: Date.now(),
					model: activeModel,
				};
				this.conversationManager.addMessage(conversation.id, doneMessage);
				this.sendMessageToWebview({ type: 'messageAdded', message: doneMessage });
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : 'Unknown error';
				const errorMessage: ChatMessage = {
					role: 'system',
					content: `❌ Failed to gather context: ${errMsg}`,
					timestamp: Date.now(),
					model: activeModel,
				};
				this.conversationManager.addMessage(conversation.id, errorMessage);
				this.sendMessageToWebview({ type: 'messageAdded', message: errorMessage });
			}
			return;
		}

		// Resolve any @-mention context references before sending to AI
		const { cleanedMessage, contexts, unresolved } = await resolveAtMentions(
			trimmedContent,
			this.lastReviewText,
			{
				ragStoragePath: this.ragStoragePath,
				config,
			},
		);

		if (unresolved.length > 0) {
			this.sendMessageToWebview({ type: 'mentionWarning', mentions: unresolved });
		}

		// Use the cleaned message (without @-tokens) as the actual user question
		const effectiveMessage = cleanedMessage || trimmedContent;

		this.sendMessageToWebview({ type: 'streamStart' });

		let assistantResponse = '';
		try {
			const contextContent = this.buildContextMessage(effectiveMessage, contexts);
			
			const contextMessage: ChatMessage = {
				role: 'system',
				content: contextContent,
				timestamp: Date.now(),
			};

			const history = [
				...this.conversationManager.getHistory(conversation.id),
				contextMessage
			];

			const provider = this.getAIProvider(config);
			assistantResponse = await provider.sendMessage(history, (chunk) => {
				this.sendMessageToWebview({ type: 'streamChunk', chunk });
			});

			const assistantMessage: ChatMessage = {
				role: 'assistant',
				content: assistantResponse,
				timestamp: Date.now(),
				model: activeModel,
			};
			this.conversationManager.addMessage(conversation.id, assistantMessage);
			this.sendMessageToWebview({ type: 'streamEnd', content: assistantResponse });
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to generate a response.';
			const limitMessage = toModelLimitChatMessage(message, activeModel);
			if (limitMessage) {
				const suffix = assistantResponse ? `\n\n${limitMessage}` : limitMessage;
				assistantResponse += suffix;
				this.sendMessageToWebview({ type: 'streamChunk', chunk: suffix });
				this.conversationManager.addMessage(conversation.id, {
					role: 'assistant',
					content: assistantResponse,
					timestamp: Date.now(),
					model: activeModel,
				});
			} else {
				this.sendMessageToWebview({ type: 'error', error: message });
			}
			this.sendMessageToWebview({ type: 'streamEnd', content: assistantResponse });
		}
	}

	private async handleModelChange(modelId: string): Promise<void> {
		const normalized = modelId.trim();
		if (!normalized) {
			return;
		}

		const config = vscode.workspace.getConfiguration('ollama-code-review');
		await config.update('model', normalized, vscode.ConfigurationTarget.Global);

		const active = this.conversationManager.getActiveConversation();
		if (active) {
			this.conversationManager.updateModel(active.id, normalized);
		}
		this.sendMessageToWebview({ type: 'modelUpdated', modelId: normalized });
		this.hydrate();
	}

	private handleNewConversation(): void {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const activeModel = getOllamaModel(config);
		const conversation = this.conversationManager.createConversation(activeModel);
		this.sendMessageToWebview({ type: 'conversationCreated', conversation });
		this.hydrate();
	}

	private handleClearHistory(): void {
		this.conversationManager.clearHistory();
		this.sendMessageToWebview({ type: 'historyCleared' });
		this.hydrate();
	}

	private hydrate(): void {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const activeModel = getOllamaModel(config);
		const conversation = this.conversationManager.getOrCreateActiveConversation(activeModel);
		this.sendMessageToWebview({
			type: 'hydrate',
			conversation,
			availableModels: this.getModelOptions(),
			activeModel,
		});
	}

	private buildContextMessage(
		latestUserMessage: string,
		contexts: ResolvedContext[] = [],
	): string {
		const sections: string[] = [
			'You are an expert software engineer helping with code review follow-ups. You have access to external tools via MCP.',
		];

		if (this.lastInjectedContext) {
			sections.push(`## Additional Context\n${this.lastInjectedContext}`);
		}

		if (contexts.length > 0) {
			const contextLines = contexts.map(c => `### ${c.label}\n${c.content}`).join('\n\n');
			sections.push(`## Context References\n${contextLines}`);
		}

		sections.push(`## Latest User Message\n${latestUserMessage}`);

		return sections.join('\n\n');
	}

	private async handlePickFile(insertOffset: number): Promise<void> {
		const relativePath = await pickWorkspaceFile();
		if (relativePath) {
			this.sendMessageToWebview({ type: 'filePicked', relativePath, insertOffset });
		}
	}

	private getAIProvider(config: vscode.WorkspaceConfiguration): AIProvider {
		const model = getOllamaModel(config);
		const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
		const temperature = config.get<number>('temperature', 0);
		const provider = providerRegistry.resolve(model);
		const requestContext: ProviderRequestContext = {
			config,
			model,
			endpoint,
			temperature,
		};

		const orchestrator = new AgenticChatOrchestrator(
			this.mcpManager,
			provider,
			requestContext
		);

		return {
			sendMessage: async (messages: ChatMessage[], onChunk: (chunk: string) => void): Promise<string> => {
				return orchestrator.chat(messages, {
					onChunk,
					onToolCallStart: (tc) => {
						this.sendMessageToWebview({ type: 'toolCallStart', toolCall: tc });
					},
					onToolCallResult: (id, result) => {
						this.sendMessageToWebview({ type: 'toolCallResult', toolCallId: id, result });
					},
				});
			},
		};
	}

	private getModelOptions(): string[] {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		return config.get<string[]>('availableModels', DEFAULT_MODELS);
	}

	private sendMessageToWebview(message: WebviewOutboundMessage): void {
		void this.view?.webview.postMessage(message);
	}

	private getHtml(webview: vscode.Webview): string {
		const nonce = this.getNonce();
		const iconUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'images', 'icon.png'));
		const mentionDefs: WebviewMentionDef[] = CONTEXT_MENTION_DEFS.map(d => ({
			trigger: d.trigger,
			description: d.description,
		}));

		return getChatSidebarHtmlTemplate({ value0: (webview.cspSource), value1: (webview.cspSource), value2: (nonce), value3: (iconUri), value4: (nonce), value5: (nonce), value6: (nonce), value7: (JSON.stringify(SUPPORTED_CHAT_COMMANDS)), value8: (JSON.stringify(mentionDefs)) });
	}

	private getNonce(): string {
		const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
		let result = '';
		for (let i = 0; i < 32; i += 1) {
			result += chars.charAt(Math.floor(Math.random() * chars.length));
		}
		return result;
	}
}
