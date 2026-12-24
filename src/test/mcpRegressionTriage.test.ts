import * as assert from 'assert';
import type { AgentJobManager } from '../core/agentJobs';
import { registerRegressionTriageTools } from '../mcp/tools/regressionTriageTools';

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

suite('MCP Regression Triage Tool Test Suite', () => {
	test('returns a read-only plan with aggregate trend evidence', async () => {
		const manager = {
			listJobs: () => [],
			getJob: () => { throw new Error('unexpected getJob'); },
		} as unknown as AgentJobManager;
		const { tools, server } = createServer();
		registerRegressionTriageTools(server, manager);
		assert.deepStrictEqual([...tools.keys()], ['get_regression_triage']);
		const result = await tools.get('get_regression_triage')!({
			trend: {
				repo: 'repo-a',
				branch: 'main',
				currentScore: 50,
				baselineAverage: 100,
				dropPercent: 50,
				thresholdPercent: 20,
			},
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.trendRegression, true);
		assert.match(body.summary, /Read-only plan/);
	});

	test('reports a missing runtime without registering write tools', async () => {
		const { tools, server } = createServer();
		registerRegressionTriageTools(server, undefined);
		assert.deepStrictEqual([...tools.keys()], ['get_regression_triage']);
		const result = await tools.get('get_regression_triage')!({});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /not configured/);
	});
});
