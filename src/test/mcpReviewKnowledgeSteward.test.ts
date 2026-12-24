import * as assert from 'assert';
import { registerReviewKnowledgeStewardTools } from '../mcp/tools/reviewKnowledgeStewardTools';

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

suite('MCP Knowledge Steward Tool Test Suite', () => {
	test('returns aggregate-only knowledge and rule recommendations', async () => {
		const { tools, server } = createServer();
		registerReviewKnowledgeStewardTools(server);
		assert.deepStrictEqual([...tools.keys()], ['steward_review_knowledge']);
		const result = await tools.get('steward_review_knowledge')!({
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
			patterns: [{
				id: 'sql-migration',
				fileGlob: '**/*.sql',
				category: 'security',
				total: 10,
				recurring: 4,
				resolved: 1,
				message: 'private review text',
			}],
			existingKnowledgeIds: [],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.validation, 'benchmark');
		assert.strictEqual(body.recommendations[0].kind, 'rule');
		assert.strictEqual(body.metrics.patterns[0].message, undefined);
		assert.strictEqual(body.metrics.benchmarks[0].cases, undefined);
		assert.match(body.summary, /Read-only knowledge plan/);
		assert.strictEqual(result.content[0].text.includes('private review text'), false);
		assert.strictEqual(result.content[0].text.includes('raw benchmark error'), false);
	});

	test('returns manual review for false-positive patterns', async () => {
		const { tools, server } = createServer();
		registerReviewKnowledgeStewardTools(server);
		const result = await tools.get('steward_review_knowledge')!({
			patterns: [{ id: 'noisy-sql', total: 10, falsePositives: 4 }],
		});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.validation, 'manual_review');
		assert.strictEqual(body.recommendations[0].validation, 'manual_review');
	});
});
