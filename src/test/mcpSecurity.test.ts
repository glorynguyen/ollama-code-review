import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { mcpBridge } from '../mcp/context';
import { registerAllTools } from '../mcp/tools';
import { registerReviewTools } from '../mcp/tools/reviewTools';

type Handler = (args?: any) => Promise<any>;

function createServer() {
	const tools = new Map<string, Handler>();
	const server = {
		registerTool(name: string, _config: unknown, handler: Handler) {
			tools.set(name, handler);
		},
		tool(name: string, ...args: any[]) {
			tools.set(name, args[args.length - 1] as Handler);
		},
	};
	return { tools, server: server as any };
}

suite('MCP Security Test Suite', () => {
	let tempRoot: string;
	let originalGetConfig: typeof mcpBridge.getConfig;
	let originalGetWorkspaceRoots: typeof mcpBridge.getWorkspaceRoots;

	setup(async () => {
		tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mcp-security-')));
		originalGetConfig = mcpBridge.getConfig;
		originalGetWorkspaceRoots = mcpBridge.getWorkspaceRoots;
		(mcpBridge as any).getWorkspaceRoots = () => [tempRoot];
	});

	teardown(async () => {
		(mcpBridge as any).getConfig = originalGetConfig;
		(mcpBridge as any).getWorkspaceRoots = originalGetWorkspaceRoots;
		await fs.rm(tempRoot, { recursive: true, force: true });
	});

	function useWriteTools(allowed: boolean): void {
		(mcpBridge as any).getConfig = () => ({
			get: (key: string, defaultValue?: unknown) => key === 'mcp.allowWriteTools' ? allowed : defaultValue,
		});
	}

	test('registers only read-only tools by default', () => {
		useWriteTools(false);
		const { tools, server } = createServer();
		registerAllTools(server);

		for (const name of ['write_file', 'update_file', 'delete_file', 'set_commit_message']) {
			assert.strictEqual(tools.has(name), false, `${name} must not be registered`);
		}
		assert.strictEqual(tools.has('get_staged_diff'), true);
	});

	test('registers write tools only after explicit opt-in', () => {
		useWriteTools(true);
		const { tools, server } = createServer();
		registerAllTools(server);

		for (const name of ['write_file', 'update_file', 'delete_file', 'set_commit_message']) {
			assert.strictEqual(tools.has(name), true, `${name} must be registered`);
		}
	});

	test('rejects write handlers if write access is revoked at runtime', async () => {
		useWriteTools(true);
		const { tools, server } = createServer();
		registerAllTools(server);
		useWriteTools(false);

		const writeResult = await tools.get('write_file')!({ file_path: 'example.ts', content: 'changed' });
		const commitResult = await tools.get('set_commit_message')!({ commit_message: 'changed' });
		assert.strictEqual(writeResult.isError, true);
		assert.strictEqual(commitResult.isError, true);
		assert.match(writeResult.content[0].text, /disabled/);
		assert.match(commitResult.content[0].text, /disabled/);
	});

	test('rejects file reads outside the workspace', async () => {
		const externalRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mcp-outside-')));
		const externalFile = path.join(externalRoot, 'outside.ts');
		await fs.writeFile(externalFile, 'outside-content', 'utf8');
		try {
			const { tools, server } = createServer();
			registerReviewTools(server);
			const result = await tools.get('get_file_content')!({ file_path: externalFile });
			assert.match(result.content[0].text, /Could not read file/);
			assert.doesNotMatch(result.content[0].text, /outside-content/);
		} finally {
			await fs.rm(externalRoot, { recursive: true, force: true });
		}
	});

	test('reads files inside the workspace through the same guard', async () => {
		const workspaceFile = path.join(tempRoot, 'inside.ts');
		await fs.writeFile(workspaceFile, 'inside-content', 'utf8');
		const { tools, server } = createServer();
		registerReviewTools(server);

		const result = await tools.get('get_file_content')!({ file_path: 'inside.ts' });
		assert.match(result.content[0].text, /inside-content/);
	});

	test('rejects Git commands for repositories outside the workspace', async () => {
		const externalRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mcp-git-outside-')));
		try {
			await assert.rejects(
				() => mcpBridge.runGit(externalRoot, ['status']),
				/Access denied/,
			);
		} finally {
			await fs.rm(externalRoot, { recursive: true, force: true });
		}
	});
});
