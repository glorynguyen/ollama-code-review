import * as assert from 'assert';
import {
	registerReviewOutcomeKnowledgeLoopTools,
	reviewOutcomeKnowledgePatternSchema,
} from '../mcp/tools/reviewOutcomeKnowledgeLoopTools';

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

const zeroCiFeedback = {
	failedFindings: 0,
	manualReview: 0,
	retryRecommended: 0,
	recoveredFindings: 0,
	recoveryRate: 0,
};

suite('MCP Review Outcome Knowledge Loop Tool Test Suite', () => {
	test('returns aggregate-only outcome knowledge recommendations', async () => {
		const { tools, server } = createServer();
		registerReviewOutcomeKnowledgeLoopTools(server);
		assert.deepStrictEqual([...tools.keys()], ['learn_review_outcome_knowledge']);
		const result = await tools.get('learn_review_outcome_knowledge')!({
			outcomes: [{
				failureStage: 'generate',
				outcomes: 4,
				recovered: 1,
				findingIds: ['ci-one', 'ci-two'],
				jobIds: ['job-one', 'job-two'],
				fileGlob: 'src/**',
				category: 'security',
				message: 'private finding text',
				verification: { summary: 'raw verification secret' },
			}],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.outcomes[0].id, 'outcome-generate');
		assert.strictEqual(body.outcomes[0].total, 4);
		assert.deepStrictEqual(body.outcomes[0].findingIds, ['ci-one', 'ci-two']);
		assert.ok(body.recommendations.some((item: any) => item.id === 'recurring-outcome-generate'));
		assert.strictEqual(body.approval.knowledgeBaseChange, false);
		assert.strictEqual(body.approval.rulesChange, false);
		assert.strictEqual(body.approval.retry, false);
		assert.match(body.summary, /Read-only outcome knowledge loop/);
		for (const secret of ['private finding text', 'raw verification secret', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('deduplicates existing knowledge and validates outcome pattern shape', async () => {
		const { tools, server } = createServer();
		registerReviewOutcomeKnowledgeLoopTools(server);
		const result = await tools.get('learn_review_outcome_knowledge')!({
			outcomes: [{ id: 'existing', total: 5, recurring: 3 }],
			existingKnowledgeIds: ['existing'],
			ciFeedback: zeroCiFeedback,
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'none');
		assert.deepStrictEqual(body.recommendations, []);

		assert.throws(() => reviewOutcomeKnowledgePatternSchema.parse({ total: 3 }), /stable ID or failureStage/);
		const parsed = reviewOutcomeKnowledgePatternSchema.parse({ failureStage: 'generate', outcomes: 4, recovered: 1 });
		assert.strictEqual(parsed.failureStage, 'generate');
		assert.strictEqual(parsed.outcomes, 4);
	});
});
