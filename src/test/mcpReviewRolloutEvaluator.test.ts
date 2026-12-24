import * as assert from 'assert';
import { registerReviewRolloutEvaluatorTools } from '../mcp/tools/reviewRolloutEvaluatorTools';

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

const baseline = {
	totalCases: 4,
	totalExpected: 10,
	recall: 0.8,
	falsePositiveRate: 0.1,
	anchorAccuracy: 0.9,
	averageScore: 0.7,
};

const candidate = {
	id: 'candidate-b',
	totalCases: 4,
	totalExpected: 10,
	recall: 0.85,
	falsePositiveRate: 0.05,
	anchorAccuracy: 0.95,
	averageScore: 0.9,
};

suite('MCP Review Rollout Evaluator Tool Test Suite', () => {
	test('returns an aggregate-only evaluation with stable IDs and snake-case aliases', async () => {
		const { tools, server } = createServer();
		registerReviewRolloutEvaluatorTools(server);
		assert.deepStrictEqual([...tools.keys()], ['evaluate_review_rollout']);
		const result = await tools.get('evaluate_review_rollout')!({
			baseline: { ...baseline, cases: [{ error: 'raw-benchmark-error' }] },
			candidate: { ...candidate, diff: 'private-candidate-diff' },
			evaluation: {
				run_id: 'run-1',
				job_id: 'job-1',
				finding_id: 'ci-job-1',
				status: 'completed',
				sample_size: 5,
				total_expected: 10,
				recall: 0.86,
				false_positive_rate: 0.04,
				anchor_accuracy: 0.94,
				average_score: 0.92,
				cases: [{ error: 'raw-evaluation-error' }],
			},
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.decision, 'promote');
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.runId, 'run-1');
		assert.strictEqual(body.jobId, 'job-1');
		assert.strictEqual(body.candidateId, 'candidate-b');
		assert.strictEqual(body.approval.promote, false);
		assert.strictEqual(body.approval.rollback, false);
		assert.match(body.summary, /Read-only rollout evaluation/);
		for (const secret of ['raw-benchmark-error', 'private-candidate-diff', 'raw-evaluation-error', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('returns insufficient evidence for a running canary and errors for malformed input', async () => {
		const { tools, server } = createServer();
		registerReviewRolloutEvaluatorTools(server);
		const running = await tools.get('evaluate_review_rollout')!({
			baseline,
			candidate,
			evaluation: {
				runId: 'run-1',
				status: 'running',
				sampleSize: 5,
				totalExpected: 10,
				recall: 0.86,
				falsePositiveRate: 0.04,
				anchorAccuracy: 0.94,
				averageScore: 0.92,
			},
		});
		assert.strictEqual(running.isError, undefined);
		assert.strictEqual(JSON.parse(running.content[0].text).decision, 'insufficient_evidence');

		const malformed = await tools.get('evaluate_review_rollout')!({ baseline, candidate });
		assert.strictEqual(malformed.isError, true);
	});
});
