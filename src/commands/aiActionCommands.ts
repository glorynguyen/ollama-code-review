import * as path from 'path';
import * as vscode from 'vscode';
import {
	AddDocumentationActionProvider,
	DocumentationPreviewPanel,
	ExplainCodeActionProvider,
	ExplainCodePanel,
	FixIssueActionProvider,
	FixPreviewPanel,
	GenerateTestsActionProvider,
	GenerateTestsPanel,
	detectTestFramework,
	getDocumentationStyle,
	getFrameworkOptions,
	getTestFileName,
	type FrameworkOption,
} from '../codeActions';
import { getEffectiveTestFramework } from '../config/promptLoader';
import { executeInlineEdit } from '../inlineEdit/inlineEditProvider';
import {
	generateDocumentation,
	generateFix,
	generateTests,
	getExplanation,
} from './aiActions';
import { type CommandContext } from './commandContext';

export function registerAiActionCommands(
	commandContext: CommandContext,
	onError: (error: unknown, contextMessage: string) => void,
): vscode.Disposable[] {
	const context = commandContext.extensionContext;
	const { outputChannel } = commandContext;
	const disposables: vscode.Disposable[] = [];

	disposables.push(
		vscode.languages.registerCodeActionsProvider('*', new ExplainCodeActionProvider(), {
			providedCodeActionKinds: ExplainCodeActionProvider.providedCodeActionKinds
		}),
		vscode.languages.registerCodeActionsProvider('*', new GenerateTestsActionProvider(), {
			providedCodeActionKinds: GenerateTestsActionProvider.providedCodeActionKinds
		}),
		vscode.languages.registerCodeActionsProvider('*', new FixIssueActionProvider(), {
			providedCodeActionKinds: FixIssueActionProvider.providedCodeActionKinds
		}),
		vscode.languages.registerCodeActionsProvider('*', new AddDocumentationActionProvider(), {
			providedCodeActionKinds: AddDocumentationActionProvider.providedCodeActionKinds
		})
	);

	// Explain Code command (F-005)
	const explainCodeCommand = vscode.commands.registerCommand('ollama-code-review.explainCode', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showInformationMessage('No active editor found.');
			return;
		}

		const selection = editor.selection;
		const selectedText = editor.document.getText(selection);

		if (selection.isEmpty || !selectedText.trim()) {
			vscode.window.showInformationMessage('Please select code to explain.');
			return;
		}

		try {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama: Explaining code...',
				cancellable: true
			}, async (progress, token) => {
				const explanation = await getExplanation(selectedText, editor.document.languageId);
				if (token.isCancellationRequested) { return; }

				ExplainCodePanel.createOrShow(selectedText, explanation, editor.document.languageId);
			});
		} catch (error) {
			onError(error, 'Failed to explain code.');
		}
	});

	// Generate Tests command (F-005)
	const generateTestsCommand = vscode.commands.registerCommand('ollama-code-review.generateTests', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showInformationMessage('No active editor found.');
			return;
		}

		const selection = editor.selection;
		const selectedText = editor.document.getText(selection);

		if (selection.isEmpty || !selectedText.trim()) {
			vscode.window.showInformationMessage('Please select a function or code to generate tests for.');
			return;
		}

		try {
			// 1. Resolve framework preference (defaults -> settings -> YAML)
			let framework = await getEffectiveTestFramework(outputChannel);
			const detected = await detectTestFramework(editor.document);

			// 2. Handle "ask" or explicit prompt logic
			if (framework === 'ask' || framework === 'auto') {
				// If auto, we still might want to show the picker if there are multiple strong signals
				// or if the user wants to override the detection.
				// For now, if auto, we use detected. If ask, we always show.
				if (framework === 'ask') {
					const options = getFrameworkOptions(editor.document.languageId);
					const recent = context.workspaceState.get<string[]>('recentTestFrameworks', []);

					const items: (vscode.QuickPickItem & { id?: string })[] = [];

					// Detected first
					items.push({
						label: `Detected: ${detected}`,
						description: 'Based on project files',
						id: detected,
						alwaysShow: true
					});

					// Recently used
					if (recent.length > 0) {
						items.push({ label: 'Recently Used', kind: vscode.QuickPickItemKind.Separator });
						recent.filter(r => r !== detected).forEach(r => {
							items.push({ label: r, id: r });
						});
					}

					// Common for language
					items.push({ label: `Common for ${editor.document.languageId}`, kind: vscode.QuickPickItemKind.Separator });
					options.filter((opt: FrameworkOption) => opt.id !== detected && !recent.includes(opt.id)).forEach((opt: FrameworkOption) => {
						items.push(opt);
					});

					// Manual entry
					items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
					items.push({ label: '$(edit) Other...', description: 'Enter a custom framework name', id: 'other' });

					const picked = await vscode.window.showQuickPick(items, {
						title: 'Select Test Framework',
						placeHolder: `Detected: ${detected}`
					});

					if (!picked) { return; }

					if (picked.id === 'other') {
						const custom = await vscode.window.showInputBox({
							prompt: 'Enter the name of the testing framework/library',
							placeHolder: 'e.g. cypress, playwright, ava'
						});
						if (!custom) { return; }
						framework = custom.toLowerCase();
					} else if (picked.id) {
						framework = picked.id;
					} else {
						return;
					}

					// Update recent
					const updatedRecent = [framework, ...recent.filter(r => r !== framework)].slice(0, 5);
					await context.workspaceState.update('recentTestFrameworks', updatedRecent);
				} else {
					framework = detected;
				}
			}

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: `Ollama: Generating ${framework} tests...`,
				cancellable: true
			}, async (progress, token) => {
				const result = await generateTests(selectedText, editor.document.languageId, framework);
				if (token.isCancellationRequested) { return; }

				const testFileName = getTestFileName(path.basename(editor.document.fileName), editor.document.languageId, framework);
				GenerateTestsPanel.createOrShow(
					result.code,
					testFileName,
					result.explanation,
					editor.document.fileName,
					editor.document.languageId
				);
			});
		} catch (error) {
			onError(error, 'Failed to generate tests.');
		}
	});

	// Fix Issue command (F-005) - for diagnostics
	const fixIssueCommand = vscode.commands.registerCommand('ollama-code-review.fixIssue', async (document: vscode.TextDocument, diagnostic: vscode.Diagnostic) => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document !== document) {
			vscode.window.showInformationMessage('Please ensure the file is open in the active editor.');
			return;
		}

		// Expand range to include full lines for context
		const startLine = diagnostic.range.start.line;
		const endLine = diagnostic.range.end.line;
		const expandedRange = new vscode.Range(
			new vscode.Position(Math.max(0, startLine - 2), 0),
			new vscode.Position(Math.min(document.lineCount - 1, endLine + 2), document.lineAt(Math.min(document.lineCount - 1, endLine + 2)).text.length)
		);
		const codeWithContext = document.getText(expandedRange);

		try {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama: Generating fix...',
				cancellable: true
			}, async (progress, token) => {
				const result = await generateFix(codeWithContext, diagnostic.message, document.languageId);
				if (token.isCancellationRequested) { return; }

				FixPreviewPanel.createOrShow(
					editor,
					expandedRange,
					codeWithContext,
					result.code,
					result.explanation,
					diagnostic.message,
					document.languageId
				);
			});
		} catch (error) {
			onError(error, 'Failed to generate fix.');
		}
	});

	// Fix Selection command (F-005) - for selected code
	const fixSelectionCommand = vscode.commands.registerCommand('ollama-code-review.fixSelection', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showInformationMessage('No active editor found.');
			return;
		}

		const selection = editor.selection;
		const selectedText = editor.document.getText(selection);

		if (selection.isEmpty || !selectedText.trim()) {
			vscode.window.showInformationMessage('Please select code to fix.');
			return;
		}

		try {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama: Analyzing and fixing code...',
				cancellable: true
			}, async (progress, token) => {
				const result = await generateFix(selectedText, 'General code improvement', editor.document.languageId);
				if (token.isCancellationRequested) { return; }

				FixPreviewPanel.createOrShow(
					editor,
					selection,
					selectedText,
					result.code,
					result.explanation,
					'General code improvement',
					editor.document.languageId
				);
			});
		} catch (error) {
			onError(error, 'Failed to fix code.');
		}
	});

	// Add Documentation command (F-005)
	const addDocumentationCommand = vscode.commands.registerCommand('ollama-code-review.addDocumentation', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showInformationMessage('No active editor found.');
			return;
		}

		const selection = editor.selection;
		const selectedText = editor.document.getText(selection);

		if (selection.isEmpty || !selectedText.trim()) {
			vscode.window.showInformationMessage('Please select a function or class to document.');
			return;
		}

		try {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama: Generating documentation...',
				cancellable: true
			}, async (progress, token) => {
				const docStyle = getDocumentationStyle(editor.document.languageId);
				const result = await generateDocumentation(selectedText, editor.document.languageId, docStyle);
				if (token.isCancellationRequested) { return; }

				DocumentationPreviewPanel.createOrShow(
					editor,
					selection,
					result.code,
					selectedText,
					result.explanation,
					editor.document.languageId
				);
			});
		} catch (error) {
			onError(error, 'Failed to generate documentation.');
		}
	});

	// F-024: Inline Edit Mode
	const inlineEditCommand = vscode.commands.registerCommand('ollama-code-review.inlineEdit', async () => {
		try {
			await executeInlineEdit();
		} catch (error) {
			onError(error, 'Inline Edit failed.');
		}
	});

	disposables.push(
		explainCodeCommand,
		generateTestsCommand,
		fixIssueCommand,
		fixSelectionCommand,
		addDocumentationCommand,
		inlineEditCommand,
	);

	return disposables;
}
