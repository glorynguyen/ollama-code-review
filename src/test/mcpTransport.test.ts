import * as assert from 'assert';
import * as http from 'http';
import { AddressInfo } from 'net';
import { createHttpServer, isProtectedMcpPortOwner } from '../mcp/transport';
import { mcpBridge } from '../mcp/context';

interface TestResponse {
	status: number;
	headers: http.IncomingHttpHeaders;
}

function request(port: number, headers: Record<string, string> = {}): Promise<TestResponse> {
	return new Promise((resolve, reject) => {
		const req = http.request({
			host: '127.0.0.1',
			port,
			path: '/mcp',
			method: 'POST',
			headers,
		}, (res) => {
			res.resume();
			res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
		});
		req.on('error', reject);
		req.end();
	});
}

suite('MCP Transport Test Suite', () => {
	let server: http.Server | undefined;
	let originalGetConfig: typeof mcpBridge.getConfig;
	let originalGetMcpAuthToken: typeof mcpBridge.getMcpAuthToken;

	setup(() => {
		originalGetConfig = mcpBridge.getConfig;
		originalGetMcpAuthToken = mcpBridge.getMcpAuthToken;
	});

	teardown(async () => {
		(mcpBridge as any).getConfig = originalGetConfig;
		(mcpBridge as any).getMcpAuthToken = originalGetMcpAuthToken;
		if (server) {
			const currentServer = server;
			server = undefined;
			await new Promise<void>((resolve) => currentServer.close(() => resolve()));
		}
	});

	async function startServer(config: Record<string, unknown>, token = ''): Promise<number> {
		(mcpBridge as any).getConfig = () => ({
			get: (key: string, defaultValue?: unknown) => Object.prototype.hasOwnProperty.call(config, key)
				? config[key]
				: defaultValue,
		});
		(mcpBridge as any).getMcpAuthToken = async () => token;
		server = createHttpServer(async (_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('ok');
		});
		await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
		return (server.address() as AddressInfo).port;
	}

	test('identifies VS Code extension-host processes as protected port owners', () => {
		const commandLine = [
			'/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)',
			'--type=utility',
			'--utility-sub-type=node.mojom.NodeService',
			'--type=extensionHost',
		].join(' ');

		assert.strictEqual(isProtectedMcpPortOwner(commandLine), true);
	});

	test('does not protect unrelated local port owners', () => {
		assert.strictEqual(isProtectedMcpPortOwner('node ./scripts/dev-server.js --port 19840'), false);
		assert.strictEqual(isProtectedMcpPortOwner(undefined), false);
	});

	test('allows local read-only requests without a browser origin', async () => {
		const port = await startServer({ 'mcp.allowWriteTools': false });
		const response = await request(port);
		assert.strictEqual(response.status, 200);
	});

	test('rejects browser origins that are not explicitly allowed', async () => {
		const port = await startServer({
			'mcp.allowWriteTools': false,
			'mcp.allowedOrigins': ['chrome-extension://good-extension'],
		}, 'secret');
		const response = await request(port, {
			Origin: 'chrome-extension://bad-extension',
			'X-OCR-MCP-Token': 'secret',
		});
		assert.strictEqual(response.status, 401);
		assert.strictEqual(response.headers['access-control-allow-origin'], undefined);
	});

	test('allows an exact browser origin with the required token', async () => {
		const port = await startServer({
			'mcp.allowWriteTools': false,
			'mcp.allowedOrigins': ['chrome-extension://good-extension'],
		}, 'secret');
		const response = await request(port, {
			Origin: 'chrome-extension://good-extension',
			'X-OCR-MCP-Token': 'secret',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.headers['access-control-allow-origin'], 'chrome-extension://good-extension');
	});

	test('does not treat a wildcard origin as allowed', async () => {
		const port = await startServer({
			'mcp.allowWriteTools': false,
			'mcp.allowedOrigins': ['chrome-extension://*'],
		}, 'secret');
		const response = await request(port, {
			Origin: 'chrome-extension://any-extension',
			'X-OCR-MCP-Token': 'secret',
		});
		assert.strictEqual(response.status, 401);
	});

	test('requires a token when write tools are enabled', async () => {
		const port = await startServer({ 'mcp.allowWriteTools': true });
		const response = await request(port);
		assert.strictEqual(response.status, 401);
	});
});
