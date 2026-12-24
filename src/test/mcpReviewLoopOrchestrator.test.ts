import * as assert from 'assert';
import { registerReviewLoopOrchestratorTools } from '../mcp/tools/reviewLoopOrchestratorTools';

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

suite('MCP Review Loop Orchestrator Tool Test Suite', () => {
	test('returns an aggregate-only multi-stage orchestration plan', async () => {
		const { tools, server } = createServer();
		registerReviewLoopOrchestratorTools(server);
		assert.deepStrictEqual([...tools.keys()], ['orchestrate_review_loop']);
		const result = await tools.get('orchestrate_review_loop')!({
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.8,
				cases: [{ error: 'raw benchmark error' }],
			}],
			baseline: {
				profile: 'general',
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.7,
			},
			candidates: [{
				id: 'candidate-b',
				profile: 'security',
				model: 'model-b',
				promptVariant: 'strict-v2',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
				diff: 'private diff',
			}],
			patterns: [{ id: 'sql-migration', fileGlob: '**/*.sql', total: 10, recurring: 4, resolved: 1, message: 'private review text' }],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.stages.length, 4);
		assert.strictEqual(body.approval.providerCalls, false);
		assert.strictEqual(body.approval.jobCreation, false);
		assert.match(body.summary, /Read-only orchestration plan/);
		assert.strictEqual(result.content[0].text.includes('raw benchmark error'), false);
		assert.strictEqual(result.content[0].text.includes('private diff'), false);
		assert.strictEqual(result.content[0].text.includes('private review text'), false);
	});

	test('returns a read-only empty workflow when inputs are insufficient', async () => {
		const { tools, server } = createServer();
		registerReviewLoopOrchestratorTools(server);
		const result = await tools.get('orchestrate_review_loop')!({});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'none');
		assert.strictEqual(body.requiresApproval, false);
		assert.strictEqual(body.stages[1].status, 'skipped');
		assert.strictEqual(body.stages[2].status, 'skipped');
		assert.strictEqual(body.approval.providerCalls, false);
	});
});
