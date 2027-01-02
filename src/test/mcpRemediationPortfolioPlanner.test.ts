import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerRemediationPortfolioPlannerTools } from '../mcp/tools/remediationPortfolioPlannerTools';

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

function makeJob(id: string, status: AgentJobStatus, findingId: string, second = 0): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`,
		updatedAt: `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`,
		verification: { ran: true, passed: status === 'applied', summary: 'raw-verification-secret' },
		postApplyVerification: status === 'applied' ? { ran: true, passed: true, summary: 'raw-post-apply-secret' } : undefined,
		fix: { code: 'generated-fix-secret' },
		error: 'raw-runtime-secret',
	};
}

function managerFor(jobs: readonly AgentJob[]): AgentJobManager {
	return {
		listJobs: () => [...jobs],
		getJob: (id: string) => {
			const job = jobs.find(candidate => candidate.id === id);
			if (!job) {
				throw new Error(`Unknown job ${id}`);
			}
			return job;
		},
	} as unknown as AgentJobManager;
}

suite('MCP Remediation Portfolio Planner Tool Test Suite', () => {
	test('builds a dependency-aware portfolio from bounded job evidence', async () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const previous = makeJob('job-previous', 'verification_failed', 'ci-applied', 1);
		const applied = makeJob('job-applied', 'applied', 'ci-applied', 2);
		const { tools, server } = createServer();
		registerRemediationPortfolioPlannerTools(server, managerFor([retry, previous, applied]));
		assert.deepStrictEqual([...tools.keys()], ['plan_remediation_portfolio']);
		const result = await tools.get('plan_remediation_portfolio')!({
			job_ids: [retry.id, previous.id, applied.id],
			evaluate_rollout: true,
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.metrics.totalCandidates, 4);
		assert.strictEqual(body.metrics.selected, 4);
		assert.strictEqual(body.selections.length, 4);
		assert.strictEqual(body.manualReview.length, 0);
		assert.strictEqual(body.blocked.length, 0);
		const selectedIds = new Set(body.selections.map((item: any) => item.id));
		for (const [index, item] of body.selections.entries()) {
			assert.ok(item.dependencies.every((dependency: string) => selectedIds.has(dependency)));
			assert.ok(item.dependencies.every((dependency: string) => body.selections.findIndex((candidate: any) => candidate.id === dependency) < index));
		}
		assert.strictEqual(body.metrics.budget.attempts.limit, 2);
		assert.strictEqual(body.metrics.budget.runs.limit, 3);
		assert.strictEqual(body.metrics.budget.jobs.limit, 2);
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(body.approval.rollout, false);
		assert.match(body.summary, /Read-only portfolio planning/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('preserves F-071 manual review gates in the portfolio', async () => {
		const { tools, server } = createServer();
		registerRemediationPortfolioPlannerTools(server, managerFor([]));
		const result = await tools.get('plan_remediation_portfolio')!({
			outcomes: [
				{ id: 'recurring-pattern', total: 3, recurring: 3, resolved: 0 },
				{ id: 'false-positive-pattern', total: 3, recurring: 0, resolved: 0, false_positives: 3, title: 'raw-title' },
			],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.metrics.totalCandidates, 2);
		assert.strictEqual(body.selections.length, 1);
		assert.strictEqual(body.manualReview.length, 1);
		assert.strictEqual(body.selections[0].validation, 'benchmark');
		assert.strictEqual(body.manualReview[0].validation, 'manual_review');
		assert.strictEqual(result.content[0].text.includes('raw-title'), false);
	});

	test('rejects ambiguous input and reports an unconfigured runtime', async () => {
		const { tools, server } = createServer();
		registerRemediationPortfolioPlannerTools(server, managerFor([]));
		const ambiguous = await tools.get('plan_remediation_portfolio')!({ outcomes: [], patterns: [] });
		assert.strictEqual(ambiguous.isError, true);
		assert.match(ambiguous.content[0].text, /only one/);

		const unconfiguredServer = createServer();
		registerRemediationPortfolioPlannerTools(unconfiguredServer.server, undefined);
		const unconfigured = await unconfiguredServer.tools.get('plan_remediation_portfolio')!({});
		assert.strictEqual(unconfigured.isError, true);
		assert.match(unconfigured.content[0].text, /not configured/);
	});
});
