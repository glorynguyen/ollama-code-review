import * as assert from 'assert';
import { AgentJobManager, type AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import type { EvaluationRunMetrics } from '../core/observability';
import { mcpBridge } from '../mcp/context';
import { registerJobTools } from '../mcp/tools/jobTools';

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

async function waitForStatus(manager: AgentJobManager, id: string, status: AgentJobStatus): Promise<void> {
	const deadline = Date.now() + 1000;
	while (Date.now() < deadline) {
		if (manager.getJob(id).status === status) {
			return;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${id} to reach ${status}`);
}

const finding: AgentLoopFinding = {
	id: 'finding-mcp',
	message: 'SQL injection',
	file: 'src/db.ts',
	line: 2,
};

const ciSarif = JSON.stringify({
	runs: [{
		results: [{
			ruleId: 'OCR-HIGH',
			level: 'error',
			message: { text: 'SQL injection' },
			locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 2 } } }],
		}],
	}],
});

const evaluationRun: EvaluationRunMetrics = {
	model: 'model-a',
	totalCases: 1,
	totalExpected: 1,
	totalMatched: 1,
	totalDurationMs: 1000,
	cases: [{ totalActual: 1, anchored: 1, falsePositives: 0, score: 1, durationMs: 1000 }],
};

suite('MCP Agent Job Tools Test Suite', () => {
	let manager: AgentJobManager;
	let allowWriteTools: boolean;
	let originalGetConfig: typeof mcpBridge.getConfig;
	let originalResolveRepositoryPath: typeof mcpBridge.resolveRepositoryPath;
	let originalLog: typeof mcpBridge.log;

	setup(() => {
		allowWriteTools = false;
		manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => {},
			testFirst: {
				generateTest: async () => ({ filePath: 'src/example.test.ts', code: 'test code' }),
				runTest: async (_artifact, phase) => ({ ran: true, passed: phase === 'post_fix', summary: 'test result' }),
			},
		});
		originalGetConfig = mcpBridge.getConfig;
		originalResolveRepositoryPath = mcpBridge.resolveRepositoryPath;
		originalLog = mcpBridge.log;
		(mcpBridge as any).getConfig = () => ({
			get: (key: string, defaultValue?: unknown) => key === 'mcp.allowWriteTools' ? allowWriteTools : defaultValue,
		});
		(mcpBridge as any).resolveRepositoryPath = async (repositoryPath?: string) => repositoryPath || '/tmp/candidate';
		(mcpBridge as any).log = () => {};
	});

	teardown(() => {
		(mcpBridge as any).getConfig = originalGetConfig;
		(mcpBridge as any).resolveRepositoryPath = originalResolveRepositoryPath;
		(mcpBridge as any).log = originalLog;
	});

	test('registers read-only job tools by default', () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, false);
		assert.deepStrictEqual([...tools.keys()], ['list_agent_jobs', 'get_agent_job', 'get_agent_observability', 'get_ci_remediation_status']);
	});

	test('registers lifecycle mutation tools only with write access', () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		for (const name of ['create_agent_job', 'create_ci_remediation_jobs', 'create_test_first_job', 'retry_agent_job', 'approve_agent_job', 'deny_agent_job', 'cancel_agent_job']) {
			assert.strictEqual(tools.has(name), true, name);
		}
	});

	test('returns observability metrics through MCP', async () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, false, () => [evaluationRun]);
		const result = await tools.get('get_agent_observability')!({});
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.evaluation.totalRuns, 1);
		assert.strictEqual(body.evaluation.recall, 1);
		assert.strictEqual(body.jobs.totalJobs, 0);
	});

	test('creates and approves a job through MCP', async () => {
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		const created = await tools.get('create_agent_job')!({
			finding,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(created.isError, undefined);
		const job = JSON.parse(created.content[0].text);
		await waitForStatus(manager, job.id, 'approval_required');

		const approved = await tools.get('approve_agent_job')!({ job_id: job.id });
		assert.strictEqual(approved.isError, undefined);
		await waitForStatus(manager, job.id, 'applied');
	});

	test('creates and approves a test-first job through MCP', async () => {
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		const created = await tools.get('create_test_first_job')!({
			finding,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(created.isError, undefined);
		const job = JSON.parse(created.content[0].text);
		await waitForStatus(manager, job.id, 'approval_required');
		assert.strictEqual(manager.getJob(job.id).testFirst?.preFix.passed, false);
		const approved = await tools.get('approve_agent_job')!({ job_id: job.id });
		assert.strictEqual(approved.isError, undefined);
		await waitForStatus(manager, job.id, 'applied');
		assert.strictEqual(manager.getJob(job.id).testFirst?.postFix?.passed, true);
	});

	test('creates and approves CI remediation jobs from SARIF through MCP', async () => {
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		const created = await tools.get('create_ci_remediation_jobs')!({
			sarif: ciSarif,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(created.isError, undefined);
		const body = JSON.parse(created.content[0].text);
		assert.strictEqual(body.jobs.length, 1);
		assert.strictEqual(body.totalFindings, 1);
		const job = body.jobs[0];
		await waitForStatus(manager, job.id, 'approval_required');
		assert.strictEqual(manager.getJob(job.id).finding.file, 'src/db.ts');
		const approved = await tools.get('approve_agent_job')!({ job_id: job.id });
		assert.strictEqual(approved.isError, undefined);
		await waitForStatus(manager, job.id, 'applied');
		const statusResult = await tools.get('get_ci_remediation_status')!({ job_ids: [job.id] });
		const status = JSON.parse(statusResult.content[0].text);
		assert.strictEqual(status.state, 'applied');
		assert.strictEqual(status.feedback.totalFindings, 1);
		assert.strictEqual(status.feedback.retryRecommended, 0);
		assert.match(status.summary, /## CI Remediation/);
	});

	test('creates an approval-gated retry through MCP with write access', async () => {
		let verificationCalls = 0;
		const retryManager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => {
				verificationCalls += 1;
				return { ran: true, passed: verificationCalls > 1, summary: verificationCalls > 1 ? 'passed' : 'failed' };
			},
			applyFix: async () => {},
		});
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, retryManager, true);
		const original = retryManager.createJob({ ...finding, id: 'ci-retry' }, { candidateWorkspaceRoot: '/tmp/candidate' });
		await waitForStatus(retryManager, original.id, 'verification_failed');
		const result = await tools.get('retry_agent_job')!({
			job_id: original.id,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(result.isError, undefined);
		const retry = JSON.parse(result.content[0].text);
		assert.strictEqual(retry.retryOf, original.id);
		assert.strictEqual(retry.attempt, 2);
		await waitForStatus(retryManager, retry.id, 'approval_required');
		const approved = await tools.get('approve_agent_job')!({ job_id: retry.id });
		assert.strictEqual(approved.isError, undefined);
		await waitForStatus(retryManager, retry.id, 'applied');
	});

	test('checks write access again for retry', async () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		allowWriteTools = false;
		const result = await tools.get('retry_agent_job')!({
			job_id: 'job-1',
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /disabled/);
	});

	test('checks write access again when a handler runs', async () => {
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		allowWriteTools = false;
		const result = await tools.get('create_agent_job')!({
			finding,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /disabled/);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('checks write access again for test-first jobs', async () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		allowWriteTools = false;
		const result = await tools.get('create_test_first_job')!({
			finding,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /disabled/);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('checks write access again for CI remediation', async () => {
		allowWriteTools = true;
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		allowWriteTools = false;
		const result = await tools.get('create_ci_remediation_jobs')!({
			sarif: ciSarif,
			candidate_workspace_root: '/tmp/candidate',
		});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /disabled/);
		assert.strictEqual(manager.listJobs().length, 0);
	});
});
