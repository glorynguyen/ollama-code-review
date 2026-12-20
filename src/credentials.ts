import * as vscode from 'vscode';

export const CREDENTIAL_SETTINGS = [
	'claudeApiKey',
	'glmApiKey',
	'hfApiKey',
	'geminiApiKey',
	'mistralApiKey',
	'minimaxApiKey',
	'v0ApiKey',
	'openaiCompatible.apiKey',
	'github.token',
	'github.gistToken',
	'gitlab.token',
	'bitbucket.username',
	'bitbucket.appPassword',
	'notifications.slack.webhookUrl',
	'notifications.teams.webhookUrl',
	'notifications.discord.webhookUrl',
	'contentstack.apiKey',
	'contentstack.managementToken',
	'sitecore.apiKey',
	'mcp.authToken',
] as const;

export type CredentialSetting = typeof CREDENTIAL_SETTINGS[number];

const NESTED_CREDENTIAL_SETTINGS = new Set<string>([
	'contentstack.apiKey',
	'contentstack.managementToken',
	'sitecore.apiKey',
]);

let credentialContext: vscode.ExtensionContext | undefined;

export function initializeCredentialStorage(context?: vscode.ExtensionContext): void {
	credentialContext = context;
}

export function getCredentialSecretKey(setting: CredentialSetting): string {
	return `ollama-code-review.${setting}`;
}

function isNestedCredential(setting: string): boolean {
	return NESTED_CREDENTIAL_SETTINGS.has(setting);
}

function readNestedValue(value: unknown, property: string): string {
	if (!value || typeof value !== 'object') {
		return '';
	}
	const nestedValue = (value as Record<string, unknown>)[property];
	return typeof nestedValue === 'string' ? nestedValue : '';
}

function readLegacyValue(
	config: vscode.WorkspaceConfiguration,
	setting: CredentialSetting,
): string {
	if (isNestedCredential(setting)) {
		const [root, property] = setting.split('.');
		return readNestedValue(config.get(root, {}), property);
	}
	const value = config.get<unknown>(setting);
	return typeof value === 'string' ? value : '';
}

function readGlobalLegacyValue(
	config: vscode.WorkspaceConfiguration,
	setting: CredentialSetting,
): string {
	if (isNestedCredential(setting)) {
		const [root, property] = setting.split('.');
		const inspected = config.inspect<Record<string, unknown>>(root);
		return readNestedValue(inspected?.globalValue, property);
	}
	const inspected = config.inspect<string>(setting);
	return typeof inspected?.globalValue === 'string' ? inspected.globalValue : '';
}

async function clearGlobalLegacyValue(
	config: vscode.WorkspaceConfiguration,
	setting: CredentialSetting,
): Promise<void> {
	if (isNestedCredential(setting)) {
		const [root, property] = setting.split('.');
		const inspected = config.inspect<Record<string, unknown>>(root);
		const globalValue = inspected?.globalValue;
		if (!globalValue || typeof globalValue !== 'object' || !(property in globalValue)) {
			return;
		}
		const nextValue = { ...globalValue };
		delete nextValue[property];
		await config.update(root, nextValue, vscode.ConfigurationTarget.Global);
		return;
	}

	const inspected = config.inspect<string>(setting);
	if (inspected?.globalValue !== undefined) {
		await config.update(setting, undefined, vscode.ConfigurationTarget.Global);
	}
}

export async function getCredential(
	setting: CredentialSetting,
	config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration('ollama-code-review'),
): Promise<string> {
	if (!credentialContext) {
		return readLegacyValue(config, setting);
	}

	const secretKey = getCredentialSecretKey(setting);
	let storedValue: string | undefined;
	try {
		storedValue = await credentialContext.secrets.get(secretKey);
	} catch {
		return readLegacyValue(config, setting);
	}

	const globalLegacyValue = readGlobalLegacyValue(config, setting);
	if (storedValue) {
		if (globalLegacyValue) {
			try {
				await clearGlobalLegacyValue(config, setting);
			} catch {
				return storedValue;
			}
		}
		return storedValue;
	}

	const legacyValue = readLegacyValue(config, setting);
	if (legacyValue && globalLegacyValue) {
		try {
			await credentialContext.secrets.store(secretKey, legacyValue);
			await clearGlobalLegacyValue(config, setting);
		} catch {
			return legacyValue;
		}
	}
	return legacyValue;
}

export async function storeCredential(
	context: vscode.ExtensionContext,
	setting: CredentialSetting,
	value: string,
): Promise<void> {
	const normalizedValue = value.trim();
	const secretKey = getCredentialSecretKey(setting);
	if (normalizedValue) {
		await context.secrets.store(secretKey, normalizedValue);
	} else {
		await context.secrets.delete(secretKey);
	}
	await clearGlobalLegacyValue(
		vscode.workspace.getConfiguration('ollama-code-review'),
		setting,
	);
}

export async function migrateLegacyCredentials(context: vscode.ExtensionContext): Promise<void> {
	initializeCredentialStorage(context);
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	for (const setting of CREDENTIAL_SETTINGS) {
		const legacyValue = readGlobalLegacyValue(config, setting);
		if (!legacyValue) {
			continue;
		}
		try {
			const secretKey = getCredentialSecretKey(setting);
			const existingValue = await context.secrets.get(secretKey);
			if (!existingValue) {
				await context.secrets.store(secretKey, legacyValue);
			}
			await clearGlobalLegacyValue(config, setting);
		} catch {
			continue;
		}
	}
}
