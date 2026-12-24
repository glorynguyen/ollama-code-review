import * as assert from 'assert';
import { registerReviewChangeSimulatorTools } from '../mcp/tools/reviewChangeSimulatorTools';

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

suite('MCP Review Change Simulator Tool Test Suite', () => {
	test('returns aggregate-only ranked change simulations', async () => {
		const { tools, server } = createServer();
		registerReviewChangeSimulatorTools(server);
		assert.deepStrictEqual([...tools.keys()], ['simulate_review_change']);
		const result = await tools.get('simulate_review_change')!({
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
				cases: [{ error: 'raw benchmark error' }],
			}],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.recommendedCandidateId, 'candidate-b');
		assert.match(body.summary, /Read-only simulation/);
		assert.strictEqual(body.simulations[0].metrics.cases, undefined);
		assert.strictEqual(result.content[0].text.includes('raw benchmark error'), false);
	});

	test('returns manual review when evidence is insufficient', async () => {
		const { tools, server } = createServer();
		registerReviewChangeSimulatorTools(server);
		const result = await tools.get('simulate_review_change')!({
			baseline: { totalCases: 1, totalExpected: 1, recall: 0, falsePositiveRate: 1, anchorAccuracy: 0, averageScore: 0 },
			candidates: [{ id: 'candidate-b', totalCases: 1, totalExpected: 1, recall: 1, falsePositiveRate: 0, anchorAccuracy: 1, averageScore: 1 }],
		});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.simulations[0].decision, 'insufficient_evidence');
		assert.strictEqual(body.recommendedCandidateId, undefined);
	});
});
