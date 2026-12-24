import * as assert from 'assert';
import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import { registerRemediationWorkflowOrchestratorTools } from '../mcp/tools/remediationWorkflowOrchestratorTools';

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

function appliedJob(): AgentJob {
	return {
		id: 'job-1',
		finding: { id: 'ci-job-1', message: 'private finding text', file: 'src/private.ts', line: 2 },
		status: 'applied',
		verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		fix: { code: 'generated-fix-secret' },
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}

suite('MCP Remediation Workflow Orchestrator Tool Test Suite', () => {
	test('returns a sanitized workflow plan from bounded job IDs', async () => {
		const job = appliedJob();
		const manager = {
			listJobs: () => [job],
			getJob: (id: string) => {
				assert.strictEqual(id, job.id);
				return job;
			},
		} as unknown as AgentJobManager;
		const { tools, server } = createServer();
		registerRemediationWorkflowOrchestratorTools(server, manager);
		assert.deepStrictEqual([...tools.keys()], ['orchestrate_remediation_workflow']);
		const result = await tools.get('orchestrate_remediation_workflow')!({
			job_ids: [job.id],
			evaluate_rollout: true,
			sarif: 'raw-sarif-secret',
			jobs: [job],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.evaluateRollout, true);
		assert.strictEqual(body.stages.length, 4);
		assert.strictEqual(body.stages[3].status, 'approval_required');
		assert.strictEqual(body.approval.jobCreation, false);
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(result.content[0].text.includes('private finding text'), false);
		assert.strictEqual(result.content[0].text.includes('raw-verification-secret'), false);
		assert.strictEqual(result.content[0].text.includes('generated-fix-secret'), false);
		assert.strictEqual(result.content[0].text.includes('raw-sarif-secret'), false);
		assert.match(body.summary, /Read-only orchestration plan/);
	});

	test('reports a missing runtime and rejects duplicate IDs', async () => {
		const { tools, server } = createServer();
		registerRemediationWorkflowOrchestratorTools(server, undefined);
		const missing = await tools.get('orchestrate_remediation_workflow')!({});
		assert.strictEqual(missing.isError, true);
		assert.match(missing.content[0].text, /not configured/);

		const job = appliedJob();
		const manager = {
			listJobs: () => [job],
			getJob: () => job,
		} as unknown as AgentJobManager;
		registerRemediationWorkflowOrchestratorTools(server, manager);
		const duplicate = await tools.get('orchestrate_remediation_workflow')!({ job_ids: [job.id, job.id] });
		assert.strictEqual(duplicate.isError, true);
		assert.match(duplicate.content[0].text, /unique/);
	});
});
