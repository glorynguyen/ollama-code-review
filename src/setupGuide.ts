import * as vscode from 'vscode';
import { storeCredential, type CredentialSetting } from './credentials';
import { getSetupGuideHtml as getSetupGuideHtmlTemplate } from './setupGuideHtml';

const SETUP_COMPLETE_KEY = 'ollamaSetupGuideCompleted';
const OLLAMA_DEFAULT_BASE = 'http://localhost:11434';

interface OllamaStatus {
	running: boolean;
	models: string[];
	error?: string;
}

interface CloudProviderSetupMessage {
	command: 'configureCloudProvider';
	provider: string;
	model: string;
	apiKey: string;
	endpoint?: string;
	openaiModel?: string;
}

interface WebviewMessage {
	command: string;
	model?: string;
	provider?: string;
	apiKey?: string;
	endpoint?: string;
	openaiModel?: string;
}

interface CloudProviderSetup {
	id: string;
	configModel: string;
	apiKeySetting: CredentialSetting;
	modelSetting?: string;
	endpointSetting?: string;
}

const CLOUD_PROVIDER_SETUP: Record<string, CloudProviderSetup> = {
	anthropic: {
		id: 'anthropic',
		configModel: '',
		apiKeySetting: 'claudeApiKey',
	},
	gemini: {
		id: 'gemini',
		configModel: '',
		apiKeySetting: 'geminiApiKey',
	},
	mistral: {
		id: 'mistral',
		configModel: '',
		apiKeySetting: 'mistralApiKey',
	},
	huggingface: {
		id: 'huggingface',
		configModel: 'huggingface',
		apiKeySetting: 'hfApiKey',
		modelSetting: 'hfModel',
	},
	v0: {
		id: 'v0',
		configModel: '',
		apiKeySetting: 'v0ApiKey',
	},
	glm: {
		id: 'glm',
		configModel: '',
		apiKeySetting: 'glmApiKey',
	},
	minimax: {
		id: 'minimax',
		configModel: '',
		apiKeySetting: 'minimaxApiKey',
	},
	openaiCompatible: {
		id: 'openaiCompatible',
		configModel: 'openai-compatible',
		apiKeySetting: 'openaiCompatible.apiKey',
		modelSetting: 'openaiCompatible.model',
		endpointSetting: 'openaiCompatible.endpoint',
	},
};

async function configureCloudProvider(msg: CloudProviderSetupMessage, context: vscode.ExtensionContext): Promise<string> {
	const provider = CLOUD_PROVIDER_SETUP[msg.provider];
	const apiKey = msg.apiKey?.trim();
	const selectedModel = msg.model?.trim();

	if (!provider) {
		throw new Error('Unknown cloud provider.');
	}
	if (!apiKey) {
		throw new Error('API token is required.');
	}

	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const model = provider.configModel || selectedModel;
	if (!model) {
		throw new Error('Model is required.');
	}

	await config.update('model', model, vscode.ConfigurationTarget.Global);
	await storeCredential(context, provider.apiKeySetting, apiKey);

	if (provider.modelSetting) {
		const providerModel = provider.id === 'openaiCompatible' ? msg.openaiModel?.trim() : selectedModel;
		if (!providerModel) {
			throw new Error('Provider model is required.');
		}
		await config.update(provider.modelSetting, providerModel, vscode.ConfigurationTarget.Global);
	}

	if (provider.endpointSetting) {
		const endpoint = msg.endpoint?.trim();
		if (!endpoint) {
			throw new Error('Endpoint is required.');
		}
		if (!endpoint.startsWith('http://') && !endpoint.startsWith('https://')) {
			throw new Error('Endpoint must start with http:// or https://.');
		}
		await config.update(provider.endpointSetting, endpoint, vscode.ConfigurationTarget.Global);
	}

	return model;
}

/**
 * Check if Ollama is reachable and list installed models.
 */
async function checkOllamaStatus(): Promise<OllamaStatus> {
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const endpoint = config.get<string>('endpoint', `${OLLAMA_DEFAULT_BASE}/api/generate`);
	const baseUrl = endpoint.replace(/\/api\/generate\/?$/, '').replace(/\/$/, '');

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 3000);
		const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
		clearTimeout(timeout);

		if (!resp.ok) {
			return { running: false, models: [], error: `HTTP ${resp.status}` };
		}

		const data = await resp.json() as { models?: Array<{ name: string }> };
		const models = (data.models || []).map(m => m.name);
		return { running: true, models };
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		return { running: false, models: [], error: msg };
	}
}

/**
 * Pull an Ollama model with progress reporting.
 */
async function pullOllamaModel(modelName: string): Promise<boolean> {
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const endpoint = config.get<string>('endpoint', `${OLLAMA_DEFAULT_BASE}/api/generate`);
	const baseUrl = endpoint.replace(/\/api\/generate\/?$/, '').replace(/\/$/, '');

	return vscode.window.withProgress(
		{
			location: vscode.ProgressLocation.Notification,
			title: `Pulling model: ${modelName}`,
			cancellable: true,
		},
		async (progress: vscode.Progress<{ increment?: number; message?: string }>, token: vscode.CancellationToken) => {
			try {
				const controller = new AbortController();
				token.onCancellationRequested(() => controller.abort());

				const resp = await fetch(`${baseUrl}/api/pull`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ name: modelName, stream: true }),
					signal: controller.signal,
				});

				if (!resp.ok || !resp.body) {
					vscode.window.showErrorMessage(`Failed to pull model: HTTP ${resp.status}`);
					return false;
				}

				const reader = resp.body.getReader();
				const decoder = new TextDecoder();
				let lastPercent = 0;

				while (true) {
					const { done, value } = await reader.read();
					if (done) { break; }

					const text = decoder.decode(value, { stream: true });
					for (const line of text.split('\n').filter(Boolean)) {
						try {
							const json = JSON.parse(line) as {
								status?: string;
								completed?: number;
								total?: number;
								error?: string;
							};
							if (json.error) {
								vscode.window.showErrorMessage(`Pull failed: ${json.error}`);
								return false;
							}
							if (json.total && json.completed) {
								const pct = Math.round((json.completed / json.total) * 100);
								const increment = pct - lastPercent;
								if (increment > 0) {
									progress.report({ increment, message: `${json.status || 'downloading'} ${pct}%` });
									lastPercent = pct;
								}
							} else if (json.status) {
								progress.report({ message: json.status });
							}
						} catch {
							// ignore malformed JSON lines
						}
					}
				}

				vscode.window.showInformationMessage(`Model "${modelName}" pulled successfully.`);
				return true;
			} catch (err: unknown) {
				if (token.isCancellationRequested) {
					vscode.window.showInformationMessage('Model pull cancelled.');
					return false;
				}
				const msg = err instanceof Error ? err.message : String(err);
				vscode.window.showErrorMessage(`Failed to pull model: ${msg}`);
				return false;
			}
		},
	);
}

/**
 * Show the interactive setup guide webview.
 */
function showSetupGuidePanel(context: vscode.ExtensionContext, initialMode: 'local' | 'cloud' = 'local'): void {
	const panel = vscode.window.createWebviewPanel(
		'ollamaSetupGuide',
		'Ollama Code Review - Setup Guide',
		vscode.ViewColumn.One,
		{ enableScripts: true, retainContextWhenHidden: true },
	);

	panel.webview.html = getSetupGuideHtml(panel.webview, initialMode);

	panel.webview.onDidReceiveMessage(
		async (msg: WebviewMessage) => {
			switch (msg.command) {
				case 'checkOllama': {
					const status = await checkOllamaStatus();
					panel.webview.postMessage({ command: 'ollamaStatus', ...status });
					break;
				}
				case 'pullModel': {
					if (!msg.model) { return; }
					const success = await pullOllamaModel(msg.model);
					if (success) {
						const config = vscode.workspace.getConfiguration('ollama-code-review');
						await config.update('model', msg.model, vscode.ConfigurationTarget.Global);
						panel.webview.postMessage({ command: 'modelSelected', model: msg.model });
					}
					const status = await checkOllamaStatus();
					panel.webview.postMessage({ command: 'ollamaStatus', ...status });
					break;
				}
				case 'selectLocalModel': {
					if (!msg.model) { return; }
					const config = vscode.workspace.getConfiguration('ollama-code-review');
					await config.update('model', msg.model, vscode.ConfigurationTarget.Global);
					panel.webview.postMessage({ command: 'modelSelected', model: msg.model });
					break;
				}
				case 'configureCloudProvider': {
					try {
						const model = await configureCloudProvider(msg as CloudProviderSetupMessage, context);
						panel.webview.postMessage({
							command: 'cloudConfigured',
							model,
							provider: msg.provider,
						});
					} catch (err: unknown) {
						const message = err instanceof Error ? err.message : String(err);
						panel.webview.postMessage({ command: 'cloudConfigError', error: message });
					}
					break;
				}
				case 'finishSetup': {
					await context.globalState.update(SETUP_COMPLETE_KEY, true);
					panel.dispose();
					vscode.window.showInformationMessage(
						'Setup complete. Use the status bar or Command Palette to start reviewing code.',
					);
					break;
				}
				case 'openExternalUrl': {
					if (msg.model) {
						vscode.env.openExternal(vscode.Uri.parse(msg.model));
					}
					break;
				}
			}
		},
		undefined,
		context.subscriptions,
	);
}

function getNonce(): string {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}

function getSetupGuideHtml(webview: vscode.Webview, initialMode: 'local' | 'cloud'): string {
	const nonce = getNonce();
	return /*html*/ getSetupGuideHtmlTemplate({ value0: (webview.cspSource), value1: (webview.cspSource), value2: (nonce), value3: (nonce), value4: (initialMode) });
}

/**
 * Check if this is the first activation and show the setup guide.
 * Called from activate() in commands/index.ts.
 */
export async function maybeShowSetupGuide(context: vscode.ExtensionContext): Promise<void> {
	const alreadyCompleted = context.globalState.get<boolean>(SETUP_COMPLETE_KEY, false);
	if (alreadyCompleted) {
		return;
	}

	const choice = await vscode.window.showInformationMessage(
		'Welcome to Ollama Code Review. Set up a local Ollama model or choose a cloud provider now?',
		'Open Setup Guide',
		'Choose Cloud Model',
		'Skip Setup',
	);

	if (choice === 'Open Setup Guide') {
		showSetupGuidePanel(context);
	} else if (choice === 'Choose Cloud Model') {
		showSetupGuidePanel(context, 'cloud');
	} else if (choice === 'Skip Setup') {
		await context.globalState.update(SETUP_COMPLETE_KEY, true);
	}
}

/**
 * Show the setup guide on demand (from command palette).
 */
export function showSetupGuide(context: vscode.ExtensionContext): void {
	showSetupGuidePanel(context);
}
