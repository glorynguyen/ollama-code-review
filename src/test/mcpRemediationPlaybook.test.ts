import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerRemediationPlaybookTools } from '../mcp/tools/remediationPlaybookTools';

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

suite('MCP Remediation Playbook Tool Test Suite', () => {
	test('derives retry and verified-applied rollout playbooks from bounded job IDs', async () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const previous = makeJob('job-previous', 'verification_failed', 'ci-applied', 1);
		const applied = makeJob('job-applied', 'applied', 'ci-applied', 2);
		const { tools, server } = createServer();
		registerRemediationPlaybookTools(server, managerFor([retry, previous, applied]));
		assert.deepStrictEqual([...tools.keys()], ['plan_remediation_playbook']);
		const result = await tools.get('plan_remediation_playbook')!({
			job_ids: [retry.id, previous.id, applied.id],
			evaluate_rollout: true,
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.evaluateRollout, true);
		assert.strictEqual(body.metrics.retry, 1);
		assert.strictEqual(body.metrics.rollout, 1);
		assert.strictEqual(body.metrics.verify, 2);
		assert.strictEqual(body.steps.length, 4);
		assert.ok(body.steps.every((step: any) => step.approvalRequired === true));
		assert.ok(body.steps.some((step: any) => step.type === 'rollout' && step.dependsOn.length === 1));
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(body.approval.rollout, false);
		assert.match(body.summary, /Read-only remediation playbook/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('does not propose rollout when the latest remediation job failed', async () => {
		const previous = makeJob('job-previous', 'applied', 'ci-shared', 1);
		const latest = makeJob('job-latest', 'verification_failed', 'ci-shared', 2);
		const { tools, server } = createServer();
		registerRemediationPlaybookTools(server, managerFor([previous, latest]));
		const result = await tools.get('plan_remediation_playbook')!({
			job_ids: [previous.id, latest.id],
			evaluate_rollout: true,
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.metrics.rollout, 0);
		assert.ok(body.steps.every((step: any) => step.type !== 'rollout'));
		assert.strictEqual(body.status, 'manual_review');
	});

	test('accepts F-071 aggregate outcomes and preserves benchmark/manual validation', async () => {
		const { tools, server } = createServer();
		registerRemediationPlaybookTools(server, managerFor([]));
		const result = await tools.get('plan_remediation_playbook')!({
			outcomes: [
				{ id: 'recurring-pattern', total: 3, recurring: 3, resolved: 0 },
				{ id: 'false-positive-pattern', total: 3, recurring: 0, resolved: 0, false_positives: 3, title: 'raw-title' },
			],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.metrics.totalPatterns, 2);
		assert.strictEqual(body.steps.length, 2);
		assert.ok(body.steps.some((step: any) => step.validation === 'benchmark'));
		assert.ok(body.steps.some((step: any) => step.validation === 'manual_review'));
		assert.strictEqual(result.content[0].text.includes('raw-title'), false);
	});

	test('rejects ambiguous input and reports an unconfigured runtime', async () => {
		const { tools, server } = createServer();
		registerRemediationPlaybookTools(server, managerFor([]));
		const ambiguous = await tools.get('plan_remediation_playbook')!({ outcomes: [], patterns: [] });
		assert.strictEqual(ambiguous.isError, true);
		assert.match(ambiguous.content[0].text, /only one/);

		const unconfiguredServer = createServer();
		registerRemediationPlaybookTools(unconfiguredServer.server, undefined);
		const unconfigured = await unconfiguredServer.tools.get('plan_remediation_playbook')!({});
		assert.strictEqual(unconfigured.isError, true);
		assert.match(unconfigured.content[0].text, /not configured/);
	});
});
