import * as assert from 'assert';
import { registerReviewFeedbackOptimizerTools } from '../mcp/tools/reviewFeedbackOptimizerTools';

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

suite('MCP Review Feedback Optimizer Tool Test Suite', () => {
	test('returns aggregate-only optimization recommendations', async () => {
		const { tools, server } = createServer();
		registerReviewFeedbackOptimizerTools(server);
		assert.deepStrictEqual([...tools.keys()], ['optimize_review_feedback']);
		const result = await tools.get('optimize_review_feedback')!({
			lifecycle: { totalFindings: 20, dismissedFalsePositives: 6, recurring: 4, resolved: 1 },
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.4,
				falsePositiveRate: 0.5,
				anchorAccuracy: 0.6,
				averageScore: 0.4,
			}],
			ciFeedback: { failedFindings: 3, manualReview: 2, recoveryRate: 0.2 },
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.requiresApproval, true);
		assert.match(body.summary, /Read-only plan/);
		assert.strictEqual(body.metrics.benchmarks[0].cases, undefined);
	});

	test('returns no recommendations for insufficient evidence', async () => {
		const { tools, server } = createServer();
		registerReviewFeedbackOptimizerTools(server);
		const result = await tools.get('optimize_review_feedback')!({
			lifecycle: { totalFindings: 5, dismissedFalsePositives: 1 },
			benchmarks: [{ totalCases: 1, totalExpected: 1, recall: 0, falsePositiveRate: 1, anchorAccuracy: 0, averageScore: 0 }],
		});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'none');
		assert.deepStrictEqual(body.recommendations, []);
	});
});
