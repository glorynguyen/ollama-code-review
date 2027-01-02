import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerRemediationRiskScoreTools } from '../mcp/tools/remediationRiskScoreTools';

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

suite('MCP Remediation Risk Score Tool Test Suite', () => {
	test('scores F-070 findings and F-075 playbook steps from bounded job IDs', async () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const previous = makeJob('job-previous', 'verification_failed', 'ci-applied', 1);
		const applied = makeJob('job-applied', 'applied', 'ci-applied', 2);
		const { tools, server } = createServer();
		registerRemediationRiskScoreTools(server, managerFor([retry, previous, applied]));
		assert.deepStrictEqual([...tools.keys()], ['score_remediation_risk']);
		const result = await tools.get('score_remediation_risk')!({
			job_ids: [retry.id, previous.id, applied.id],
			evaluate_rollout: true,
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.metrics.totalPatterns, 6);
		assert.strictEqual(body.metrics.totalItems, 6);
		assert.strictEqual(body.items.length, 6);
		assert.ok(body.items.some((item: any) => item.kind === 'finding'));
		assert.ok(body.items.some((item: any) => item.kind === 'playbook' && item.playbookId));
		assert.ok(body.items.every((item: any) => item.score >= 0 && item.score <= 100));
		assert.ok(body.items.every((item: any, index: number) => index === 0 || body.items[index - 1].score >= item.score));
		assert.ok(body.items.every((item: any) => Array.isArray(item.reasonCategories)));
		assert.ok(body.metrics.approvalRequired > 0);
		assert.strictEqual(body.metrics.manualReview, 0);
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(body.approval.rollout, false);
		assert.match(body.summary, /Read-only risk scoring/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-sarif-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('scores F-071 aggregate patterns with benchmark and manual validation', async () => {
		const { tools, server } = createServer();
		registerRemediationRiskScoreTools(server, managerFor([]));
		const result = await tools.get('score_remediation_risk')!({
			outcomes: [
				{ id: 'recurring-pattern', total: 3, recurring: 3, resolved: 0 },
				{ id: 'false-positive-pattern', total: 3, recurring: 0, resolved: 0, false_positives: 3, title: 'raw-title' },
			],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'manual_review');
		assert.strictEqual(body.metrics.totalItems, 2);
		assert.ok(body.items.some((item: any) => item.validation === 'benchmark'));
		assert.ok(body.items.some((item: any) => item.validation === 'manual_review'));
		assert.ok(body.items.every((item: any) => item.kind === 'playbook'));
		assert.strictEqual(result.content[0].text.includes('raw-title'), false);
	});

	test('rejects ambiguous input and reports an unconfigured runtime', async () => {
		const { tools, server } = createServer();
		registerRemediationRiskScoreTools(server, managerFor([]));
		const ambiguous = await tools.get('score_remediation_risk')!({ outcomes: [], patterns: [] });
		assert.strictEqual(ambiguous.isError, true);
		assert.match(ambiguous.content[0].text, /only one/);

		const unconfiguredServer = createServer();
		registerRemediationRiskScoreTools(unconfiguredServer.server, undefined);
		const unconfigured = await unconfiguredServer.tools.get('score_remediation_risk')!({});
		assert.strictEqual(unconfigured.isError, true);
		assert.match(unconfigured.content[0].text, /not configured/);
	});
});
