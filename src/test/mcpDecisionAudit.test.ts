import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerDecisionAuditTools } from '../mcp/tools/decisionAuditTools';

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

function makeJob(id: string, status: AgentJobStatus, findingId: string): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		verification: { ran: true, passed: status !== 'verification_failed', summary: 'raw-verification-secret' },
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

suite('MCP Decision Audit Tool Test Suite', () => {
	test('returns aggregate decisions and categories from combined F-072/F-073 inputs', async () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const applied = makeJob('job-applied', 'applied', 'ci-applied');
		const { tools, server } = createServer();
		registerDecisionAuditTools(server, managerFor([retry, applied]));
		assert.deepStrictEqual([...tools.keys()], ['audit_review_decisions']);
		const result = await tools.get('audit_review_decisions')!({
			actions: [{ id: 'retry-1', type: 'retry', job_id: retry.id, message: 'raw-action-secret' }],
			rollouts: [{
				run_id: 'run-1',
				job_id: applied.id,
				finding_id: applied.finding.id,
				candidate_id: 'candidate-a',
				status: 'completed',
				decision: 'promote',
				sample_size: 5,
				total_expected: 10,
				cases: [{ error: 'raw-rollout-case' }],
			}],
			knowledge: [{
				id: 'rec-1',
				pattern_id: applied.finding.id,
				finding_ids: [applied.finding.id],
				job_ids: [applied.id],
				kind: 'rule',
				validation: 'manual_review',
				status: 'none',
				title: 'raw-knowledge-title',
			}],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.metrics.totalActions, 1);
		assert.strictEqual(body.metrics.allowWithApproval, 1);
		assert.strictEqual(body.metrics.totalNodes, 8);
		assert.strictEqual(body.actions[0].decision, 'allow_with_approval');
		assert.strictEqual(body.actions[0].reasonCategory, 'retry_ready');
		assert.strictEqual(body.actions[0].reason, undefined);
		assert.ok(body.manualReview.length > 0);
		assert.strictEqual(body.evidence.length, 5);
		assert.strictEqual(body.approval.rollout, false);
		assert.strictEqual(body.approval.knowledgeChange, false);
		assert.match(body.summary, /Read-only decision audit/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-action-secret', 'raw-rollout-case', 'raw-knowledge-title', 'raw-sarif-secret', 'The latest CI pre-apply verification failure']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('rejects invalid input and reports an unconfigured runtime', async () => {
		const job = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const { tools, server } = createServer();
		registerDecisionAuditTools(server, managerFor([job]));
		const duplicate = await tools.get('audit_review_decisions')!({ job_ids: [job.id, job.id] });
		assert.strictEqual(duplicate.isError, true);
		assert.match(duplicate.content[0].text, /unique/);
		const invalid = await tools.get('audit_review_decisions')!({ actions: [{ id: 'bad', type: 'unknown' }] });
		assert.strictEqual(invalid.isError, true);

		const unconfiguredServer = createServer();
		registerDecisionAuditTools(unconfiguredServer.server, undefined);
		const unconfigured = await unconfiguredServer.tools.get('audit_review_decisions')!({});
		assert.strictEqual(unconfigured.isError, true);
		assert.match(unconfigured.content[0].text, /not configured/);
	});
});
