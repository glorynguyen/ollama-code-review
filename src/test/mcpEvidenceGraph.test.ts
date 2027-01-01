import * as assert from 'assert';
import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import { registerEvidenceGraphTools } from '../mcp/tools/evidenceGraphTools';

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

function makeApplied(): AgentJob {
	return {
		id: 'job-1',
		finding: { id: 'ci-one', message: 'private finding text', file: 'src/private.ts', line: 2 },
		status: 'applied',
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		postApplyVerification: { ran: true, passed: true, summary: 'raw-post-apply-secret' },
		fix: { code: 'generated-fix-secret' },
		error: 'raw-runtime-secret',
	};
}

function managerFor(job: AgentJob): AgentJobManager {
	return {
		listJobs: () => [job],
		getJob: (id: string) => {
			if (id !== job.id) {
				throw new Error(`Unknown job ${id}`);
			}
			return job;
		},
	} as unknown as AgentJobManager;
}

suite('MCP Evidence Graph Tool Test Suite', () => {
	test('builds a bounded graph from aggregate rollout and knowledge aliases', async () => {
		const job = makeApplied();
		const { tools, server } = createServer();
		registerEvidenceGraphTools(server, managerFor(job));
		assert.deepStrictEqual([...tools.keys()], ['trace_review_evidence']);
		const result = await tools.get('trace_review_evidence')!({
			rollouts: [{
				run_id: 'run-1',
				job_id: job.id,
				finding_id: job.finding.id,
				candidate_id: 'candidate-a',
				status: 'completed',
				decision: 'promote',
				sample_size: 5,
				total_expected: 10,
				cases: [{ error: 'raw-rollout-case' }],
			}],
			knowledge: [{
				id: 'rec-1',
				pattern_id: job.finding.id,
				finding_ids: [job.finding.id],
				job_ids: [job.id],
				kind: 'rule',
				validation: 'benchmark',
				status: 'approval_required',
				title: 'raw-knowledge-title',
			}],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.metrics.nodes, 5);
		assert.strictEqual(body.metrics.edges, 6);
		assert.strictEqual(body.metrics.reviews, 1);
		assert.strictEqual(body.metrics.remediations, 1);
		assert.strictEqual(body.metrics.verifications, 1);
		assert.strictEqual(body.metrics.rollouts, 1);
		assert.strictEqual(body.metrics.knowledge, 1);
		assert.deepStrictEqual(body.nodes.map((node: any) => node.id), [
			'review-ci-one',
			'remediation-job-1',
			'verification-job-1',
			'rollout-run-1',
			'knowledge-rec-1',
		]);
		assert.strictEqual(body.approval.rollout, false);
		assert.strictEqual(body.approval.knowledgeChange, false);
		assert.match(body.summary, /Read-only evidence graph/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-rollout-case', 'raw-knowledge-title', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('rejects duplicate job IDs and invalid aggregate signals', async () => {
		const job = makeApplied();
		const { tools, server } = createServer();
		registerEvidenceGraphTools(server, managerFor(job));
		const duplicate = await tools.get('trace_review_evidence')!({ job_ids: [job.id, job.id] });
		assert.strictEqual(duplicate.isError, true);
		assert.match(duplicate.content[0].text, /unique/);
		const invalid = await tools.get('trace_review_evidence')!({
			rollouts: [{ runId: 'run-1', status: 'completed', decision: 'unknown' }],
		});
		assert.strictEqual(invalid.isError, true);
	});

	test('reports an unconfigured job runtime', async () => {
		const { tools, server } = createServer();
		registerEvidenceGraphTools(server, undefined);
		const result = await tools.get('trace_review_evidence')!({});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /not configured/);
	});
});
