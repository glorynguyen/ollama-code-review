import * as assert from 'assert';
import { registerReviewRolloutPlannerTools } from '../mcp/tools/reviewRolloutPlannerTools';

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

suite('MCP Review Rollout Planner Tool Test Suite', () => {
	test('returns an aggregate-only dry-run rollout plan', async () => {
		const { tools, server } = createServer();
		registerReviewRolloutPlannerTools(server);
		assert.deepStrictEqual([...tools.keys()], ['plan_review_rollout']);
		const result = await tools.get('plan_review_rollout')!({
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
				diff: 'private diff',
			}],
			rollout: { sampleSize: 6, canaryPercent: 20, schedule: { intervalMinutes: 30, maxRuns: 4 } },
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.candidateId, 'candidate-b');
		assert.strictEqual(body.canary.sampleSize, 6);
		assert.strictEqual(body.canary.schedule.mode, 'dry_run');
		assert.strictEqual(body.approval.liveProviderRun, false);
		assert.match(body.summary, /Read-only rollout plan/);
		assert.strictEqual(result.content[0].text.includes('raw benchmark error'), false);
		assert.strictEqual(result.content[0].text.includes('private diff'), false);
	});

	test('does not plan a rollout without a promotable candidate', async () => {
		const { tools, server } = createServer();
		registerReviewRolloutPlannerTools(server);
		const result = await tools.get('plan_review_rollout')!({
			baseline: { totalCases: 4, totalExpected: 10, recall: 0.8, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.7 },
			candidates: [],
		});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'none');
		assert.strictEqual(body.requiresApproval, false);
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.simulation, undefined);
	});
});
