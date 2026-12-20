import * as assert from 'assert';
import * as vscode from 'vscode';
import {
	getCredential,
	getCredentialSecretKey,
	initializeCredentialStorage,
	migrateLegacyCredentials,
	storeCredential,
} from '../credentials';

function createContext(initialValues: Record<string, string> = {}) {
	const values = new Map(Object.entries(initialValues));
	const context = {
		secrets: {
			get: async (key: string) => values.get(key),
			store: async (key: string, value: string) => {
				values.set(key, value);
			},
			delete: async (key: string) => {
				values.delete(key);
			},
		},
	} as unknown as vscode.ExtensionContext;
	return { context, values };
}

function createConfig(
	effectiveValues: Record<string, unknown>,
	globalValues: Record<string, unknown> = effectiveValues,
) {
	return {
		get(key: string, defaultValue?: unknown) {
			return Object.prototype.hasOwnProperty.call(effectiveValues, key)
				? effectiveValues[key]
				: defaultValue;
		},
		inspect(key: string) {
			return { globalValue: globalValues[key] };
		},
		async update(key: string, value: unknown) {
			if (value === undefined) {
				delete globalValues[key];
			} else {
				globalValues[key] = value;
			}
		},
	} as unknown as vscode.WorkspaceConfiguration;
}

suite('Credential Storage Test Suite', () => {
	let originalGetConfiguration: typeof vscode.workspace.getConfiguration;

	setup(() => {
		originalGetConfiguration = vscode.workspace.getConfiguration;
	});

	teardown(() => {
		(vscode.workspace as any).getConfiguration = originalGetConfiguration;
		initializeCredentialStorage();
	});

	test('prefers SecretStorage over legacy settings', async () => {
		const secretKey = getCredentialSecretKey('claudeApiKey');
		const { context } = createContext({ [secretKey]: 'secure-value' });
		initializeCredentialStorage(context);
		const config = createConfig({ claudeApiKey: 'legacy-value' });

		assert.strictEqual(await getCredential('claudeApiKey', config), 'secure-value');
	});

	test('falls back to legacy settings when no secret exists', async () => {
		const { context } = createContext();
		initializeCredentialStorage(context);
		const config = createConfig({ claudeApiKey: 'legacy-value' });

		assert.strictEqual(await getCredential('claudeApiKey', config), 'legacy-value');
	});

	test('migrates a global legacy value on first read', async () => {
		const { context, values } = createContext();
		initializeCredentialStorage(context);
		const globalValues: Record<string, unknown> = { claudeApiKey: 'legacy-value' };
		const config = createConfig({ claudeApiKey: 'legacy-value' }, globalValues);

		assert.strictEqual(await getCredential('claudeApiKey', config), 'legacy-value');
		assert.strictEqual(values.get(getCredentialSecretKey('claudeApiKey')), 'legacy-value');
		assert.strictEqual(globalValues.claudeApiKey, undefined);
	});

	test('does not promote workspace-only legacy values to global secrets', async () => {
		const { context, values } = createContext();
		initializeCredentialStorage(context);
		const config = createConfig({ claudeApiKey: 'workspace-value' }, {});

		assert.strictEqual(await getCredential('claudeApiKey', config), 'workspace-value');
		assert.strictEqual(values.size, 0);
	});

	test('stores new credentials securely and clears the global legacy value', async () => {
		const { context, values } = createContext();
		const globalValues: Record<string, unknown> = { claudeApiKey: 'legacy-value' };
		const config = createConfig({ claudeApiKey: 'legacy-value' }, globalValues);
		(vscode.workspace as any).getConfiguration = () => config;

		await storeCredential(context, 'claudeApiKey', '  new-secret  ');

		assert.strictEqual(values.get(getCredentialSecretKey('claudeApiKey')), 'new-secret');
		assert.strictEqual(globalValues.claudeApiKey, undefined);
	});

	test('migrates flat and nested global credentials without dropping sibling settings', async () => {
		const { context, values } = createContext();
		const globalValues: Record<string, unknown> = {
			'github.token': 'legacy-github',
			contentstack: {
				apiKey: 'legacy-contentstack',
				managementToken: 'legacy-management',
				apiHost: 'https://example.invalid',
			},
		};
		const config = createConfig(globalValues, globalValues);
		(vscode.workspace as any).getConfiguration = () => config;

		await migrateLegacyCredentials(context);

		assert.strictEqual(values.get(getCredentialSecretKey('github.token')), 'legacy-github');
		assert.strictEqual(values.get(getCredentialSecretKey('contentstack.apiKey')), 'legacy-contentstack');
		assert.strictEqual(values.get(getCredentialSecretKey('contentstack.managementToken')), 'legacy-management');
		assert.deepStrictEqual(globalValues.contentstack, {
			apiHost: 'https://example.invalid',
		});
		assert.strictEqual(globalValues['github.token'], undefined);
	});
});
