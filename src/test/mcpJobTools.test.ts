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
		assert.deepStrictEqual([...tools.keys()], ['list_agent_jobs', 'get_agent_job', 'get_agent_observability']);
	});

	test('registers lifecycle mutation tools only with write access', () => {
		const { tools, server } = createServer();
		registerJobTools(server, manager, true);
		for (const name of ['create_agent_job', 'approve_agent_job', 'deny_agent_job', 'cancel_agent_job']) {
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
});
