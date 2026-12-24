import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerRemediationOutcomeLearnerTools } from '../mcp/tools/remediationOutcomeLearnerTools';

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

function makeJob(id: string, status: AgentJobStatus, findingId = 'ci-retry'): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		verification: { ran: true, passed: false, summary: 'raw-verification-secret' },
		fix: { code: 'generated-fix-secret' },
		error: 'raw-runtime-secret',
	};
}

suite('MCP Remediation Outcome Learner Tool Test Suite', () => {
	test('returns aggregate recommendations from job IDs without raw content', async () => {
		const job = makeJob('job-1', 'verification_failed');
		const manager = {
			listJobs: () => [job],
			getJob: (id: string) => id === job.id ? job : undefined,
		} as unknown as AgentJobManager;
		const { tools, server } = createServer();
		registerRemediationOutcomeLearnerTools(server, manager);
		assert.deepStrictEqual([...tools.keys()], ['learn_remediation_outcomes']);
		const result = await tools.get('learn_remediation_outcomes')!({
			job_ids: [job.id],
			sarif: 'raw-sarif-secret',
			finding: { message: 'raw-finding-secret' },
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.actions[0].recommendation, 'retry_with_approval');
		assert.strictEqual(body.actions[0].recommendedTool, 'retry_agent_job');
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(body.approval.testFirst, false);
		assert.match(body.summary, /Read-only outcome learning/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-sarif-secret', 'raw-finding-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('rejects duplicate IDs and reports an unconfigured runtime', async () => {
		const job = makeJob('job-1', 'verification_failed');
		const manager = {
			listJobs: () => [job],
			getJob: () => job,
		} as unknown as AgentJobManager;
		const { tools, server } = createServer();
		registerRemediationOutcomeLearnerTools(server, manager);
		const duplicate = await tools.get('learn_remediation_outcomes')!({ job_ids: [job.id, job.id] });
		assert.strictEqual(duplicate.isError, true);
		assert.match(duplicate.content[0].text, /unique/);

		const unconfiguredServer = createServer();
		registerRemediationOutcomeLearnerTools(unconfiguredServer.server, undefined);
		const unconfigured = await unconfiguredServer.tools.get('learn_remediation_outcomes')!({});
		assert.strictEqual(unconfigured.isError, true);
		assert.match(unconfigured.content[0].text, /not configured/);
	});
});
