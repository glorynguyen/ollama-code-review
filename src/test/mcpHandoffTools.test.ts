import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { mcpBridge } from '../mcp/context';
import { registerHandoffTools } from '../mcp/tools/handoffTools';

type Handler = (args?: any) => Promise<any>;

function createServer(): { tools: Map<string, Handler>; server: any } {
	const tools = new Map<string, Handler>();
	const server = {
		registerTool(name: string, _config: unknown, handler: Handler): void {
			tools.set(name, handler);
		},
	};
	return { tools, server };
}

const diff = [
	'diff --git a/src/db.ts b/src/db.ts',
	'--- a/src/db.ts',
	'+++ b/src/db.ts',
	'@@ -1,2 +1,3 @@',
	' const db = connect();',
	'+db.query("SELECT * FROM users WHERE id = " + userId);',
].join('\n');

const reviewText = JSON.stringify({
	schemaVersion: '1.0.0',
	summary: 'Security review',
	findings: [{
		id: 'finding-1',
		severity: 'critical',
		title: 'SQL injection',
		summary: 'User input is concatenated into the query.',
		confidence: 0.98,
		anchor: { file: 'src/db.ts', line: 2 },
		evidence: [{
			kind: 'diff',
			summary: 'Added query',
			quote: 'db.query("SELECT * FROM users WHERE id = " + userId);',
			anchor: { file: 'src/db.ts', line: 2 },
		}],
		fix: { summary: 'Use parameters', replacement: 'db.query("SELECT * FROM users WHERE id = ?", [userId]);' },
	}],
});

suite('MCP Agent Handoff Tools Test Suite', () => {
	let tempRoot: string;
	let originalExtensionContext: unknown;
	let originalOutputChannel: unknown;
	let originalGetWorkspaceRoots: typeof mcpBridge.getWorkspaceRoots;
	let originalRunGit: typeof mcpBridge.runGit;
	let originalLog: typeof mcpBridge.log;

	setup(async () => {
		tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mcp-handoff-')));
		originalExtensionContext = (mcpBridge as any).extensionContext;
		originalOutputChannel = (mcpBridge as any).outputChannel;
		originalGetWorkspaceRoots = mcpBridge.getWorkspaceRoots;
		originalRunGit = mcpBridge.runGit;
		originalLog = mcpBridge.log;
		(mcpBridge as any).getWorkspaceRoots = () => [tempRoot];
		(mcpBridge as any).log = () => {};
		mcpBridge.initialize({
			globalState: { get: (_key: string, defaultValue?: unknown) => defaultValue },
			globalStorageUri: { fsPath: tempRoot },
		} as any, { appendLine: () => {} } as any);
	});

	teardown(async () => {
		(mcpBridge as any).extensionContext = originalExtensionContext;
		(mcpBridge as any).outputChannel = originalOutputChannel;
		(mcpBridge as any).getWorkspaceRoots = originalGetWorkspaceRoots;
		(mcpBridge as any).runGit = originalRunGit;
		(mcpBridge as any).log = originalLog;
		await fs.rm(tempRoot, { recursive: true, force: true });
	});

	test('registers the read-only agent handoff tool', () => {
		const { tools, server } = createServer();
		registerHandoffTools(server);
		assert.deepStrictEqual([...tools.keys()], ['get_agent_review_handoff']);
	});

	test('returns schema 1.0 handoff JSON from review text', async () => {
		const { tools, server } = createServer();
		registerHandoffTools(server);
		const result = await tools.get('get_agent_review_handoff')!({
			review_text: reviewText,
			diff,
			repository_path: tempRoot,
			verification_commands: ['npm run test:unit'],
		});
		const body = JSON.parse(result.content[0].text);

		assert.strictEqual(result.isError, undefined);
		assert.strictEqual(body.schemaVersion, '1.0');
		assert.strictEqual(body.findings[0].anchor.file, 'src/db.ts');
		assert.strictEqual(body.findings[0].anchor.line, 2);
		assert.strictEqual(body.findings[0].suggestedPatch.type, 'replacement');
		assert.deepStrictEqual(body.verification.commands, ['npm run test:unit']);
	});

	test('uses the staged diff when diff is omitted', async () => {
		let gitCalled = false;
		(mcpBridge as any).runGit = async (repoPath: string, args: string[]) => {
			gitCalled = true;
			assert.strictEqual(repoPath, tempRoot);
			assert.deepStrictEqual(args, ['diff', '--staged']);
			return diff;
		};
		const { tools, server } = createServer();
		registerHandoffTools(server);
		const result = await tools.get('get_agent_review_handoff')!({
			review_text: reviewText,
			repository_path: tempRoot,
			verification_commands: ['npm run test:unit'],
		});
		const body = JSON.parse(result.content[0].text);

		assert.strictEqual(gitCalled, true);
		assert.strictEqual(body.findings[0].evidence[0].content, 'db.query("SELECT * FROM users WHERE id = " + userId);');
	});
});
