import * as vscode from 'vscode';
import {
	JsonVectorStore,
	getRagConfig,
	resolveRagStoragePath,
	indexWorkspace,
	isEmbeddingModelAvailable,
} from '../rag';

export interface RagCommandsContext {
	extensionContext: vscode.ExtensionContext;
	outputChannel: vscode.OutputChannel;
	getRagVectorStore(): JsonVectorStore | undefined;
	setRagVectorStore(store: JsonVectorStore | undefined): void;
	getRagUseOllamaEmbeddings(): boolean | undefined;
	setRagUseOllamaEmbeddings(value: boolean | undefined): void;
}

export function registerRagCommands(
	commandContext: RagCommandsContext,
): [vscode.Disposable, vscode.Disposable] {
	const context = commandContext.extensionContext;
	const { outputChannel } = commandContext;

	const indexCodebaseCommand = vscode.commands.registerCommand(
		'ollama-code-review.indexCodebase',
		async () => {
			const ragConfig = getRagConfig();
			if (!ragConfig.enabled) {
				const enable = await vscode.window.showInformationMessage(
					'RAG is disabled. Enable it to index your codebase for enhanced reviews.',
					'Enable RAG',
				);
				if (enable !== 'Enable RAG') { return; }
				await vscode.workspace.getConfiguration('ollama-code-review').update('rag.enabled', true, vscode.ConfigurationTarget.Global);
			}
			let ragVectorStore = commandContext.getRagVectorStore();
			if (!ragVectorStore) {
				ragVectorStore = new JsonVectorStore(resolveRagStoragePath(context));
				commandContext.setRagVectorStore(ragVectorStore);
			}
			const config = getRagConfig();
			const vscodeConfig = vscode.workspace.getConfiguration('ollama-code-review');
			const endpoint = vscodeConfig.get<string>('endpoint', 'http://localhost:11434/api/generate');
			let ragUseOllamaEmbeddings = commandContext.getRagUseOllamaEmbeddings();
			if (ragUseOllamaEmbeddings === undefined) {
				ragUseOllamaEmbeddings = await isEmbeddingModelAvailable(config.embeddingModel, endpoint);
				commandContext.setRagUseOllamaEmbeddings(ragUseOllamaEmbeddings);
				outputChannel.appendLine(`[RAG] Ollama embedding model "${config.embeddingModel}": ${ragUseOllamaEmbeddings ? 'available' : 'not available — using fallback TF-IDF embeddings'}`);
			}
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: 'Ollama Code Review: Indexing codebase…', cancellable: true },
				async (_progress, token) => {
					const stats = await indexWorkspace(ragVectorStore!, config, endpoint, ragUseOllamaEmbeddings!, outputChannel, token);
					vscode.window.showInformationMessage(
						`Codebase indexed: ${stats.filesIndexed} files, ${stats.chunksCreated} chunks (${(stats.durationMs / 1000).toFixed(1)}s)`
					);
				},
			);
		}
	);

	const clearRagIndexCommand = vscode.commands.registerCommand(
		'ollama-code-review.clearRagIndex',
		() => {
			const ragVectorStore = commandContext.getRagVectorStore();
			if (ragVectorStore) {
				ragVectorStore.clear();
				outputChannel.appendLine('[RAG] Index cleared.');
			}
			vscode.window.showInformationMessage('Ollama Code Review: RAG codebase index cleared.');
		}
	);

	return [indexCodebaseCommand, clearRagIndexCommand];
}
