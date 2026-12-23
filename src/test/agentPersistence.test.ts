import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AgentFileStore } from '../agent/persistence';
import { AgentJobManager, type AgentJob, type AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import { createEvaluationRunProvider, type EvaluationRunMetrics } from '../core/observability';

const finding: AgentLoopFinding = {
	id: 'finding-1',
	message: 'SQL injection',
	file: 'src/db.ts',
	line: 2,
};

const dependencies = {
	generateFix: async () => undefined,
	verifyFix: async () => ({ ran: false, passed: true, summary: 'disabled' }),
};

function makeJob(id: string, status: AgentJobStatus, fix?: unknown): AgentJob {
	return {
		id,
		finding,
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		...(fix === undefined ? {} : { fix }),
	};
}

function makeRun(provider: string): EvaluationRunMetrics {
	return {
		provider,
		model: 'test-model',
		totalCases: 1,
		totalExpected: 1,
		totalMatched: 1,
		totalDurationMs: 10,
		cases: [{ totalActual: 1, anchored: 1, falsePositives: 0, score: 1, durationMs: 10 }],
	};
}

async function waitForTerminal(manager: AgentJobManager, id: string): Promise<AgentJob> {
	const deadline = Date.now() + 1000;
	while (Date.now() < deadline) {
		const job = manager.getJob(id);
		if (!['queued', 'running', 'approval_required'].includes(job.status)) {
			return job;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${id}`);
}

async function waitForStatus(manager: AgentJobManager, id: string, status: AgentJobStatus): Promise<AgentJob> {
	const deadline = Date.now() + 1000;
	while (Date.now() < deadline) {
		const job = manager.getJob(id);
		if (job.status === status) {
			return job;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${id} to reach ${status}`);
}

suite('Agent persistence', () => {
	let directory: string;

	setup(() => {
		directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-agent-persistence-'));
	});

	teardown(() => {
		fs.rmSync(directory, { recursive: true, force: true });
	});

	test('restores only terminal jobs and advances restored IDs', () => {
		const store = new AgentFileStore(directory);
		store.saveJobs([
			makeJob('job-1', 'applied', { fixedCode: 'do not persist' }),
			makeJob('job-2', 'approval_required'),
		]);
		const manager = new AgentJobManager(dependencies, { jobStore: store });

		assert.deepStrictEqual(manager.listJobs().map(job => job.id), ['job-1']);
		assert.strictEqual(manager.getJob('job-1').fix, undefined);
		assert.strictEqual(manager.createJob(finding, { candidateWorkspaceRoot: directory }).id, 'job-3');
	});

	test('persists terminal jobs without generated fix content', async () => {
		const store = new AgentFileStore(directory);
		const manager = new AgentJobManager(dependencies, { jobStore: store });
		const created = manager.createJob(finding, { candidateWorkspaceRoot: directory });
		await waitForTerminal(manager, created.id);

		const restored = new AgentJobManager(dependencies, { jobStore: store });
		assert.deepStrictEqual(restored.listJobs().map(job => job.id), [created.id]);
		assert.strictEqual(restored.getJob(created.id).fix, undefined);
		const payload = JSON.parse(fs.readFileSync(path.join(directory, 'agent-jobs.json'), 'utf8')) as {
			jobs: Array<Record<string, unknown>>;
		};
		assert.strictEqual(payload.jobs[0].fix, undefined);
	});

	test('persists post-apply evidence without generated fix content', async () => {
		const store = new AgentFileStore(directory);
		const manager = new AgentJobManager({
			...dependencies,
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => undefined,
			verifyAppliedFix: async () => ({ ran: true, passed: false, summary: 'post-apply failed' }),
		}, { jobStore: store });
		const created = manager.createJob(finding, { candidateWorkspaceRoot: directory });
		await waitForStatus(manager, created.id, 'approval_required');
		manager.approveJob(created.id);
		await waitForStatus(manager, created.id, 'post_apply_verification_failed');

		const restored = new AgentJobManager(dependencies, { jobStore: store });
		const restoredJob = restored.getJob(created.id);
		assert.strictEqual(restoredJob.fix, undefined);
		assert.deepStrictEqual(restoredJob.postApplyVerification, { ran: true, passed: false, summary: 'post-apply failed' });
		const payload = JSON.parse(fs.readFileSync(path.join(directory, 'agent-jobs.json'), 'utf8')) as {
			jobs: Array<Record<string, unknown>>;
		};
		assert.strictEqual(payload.jobs[0].fix, undefined);
		assert.deepStrictEqual(payload.jobs[0].postApplyVerification, { ran: true, passed: false, summary: 'post-apply failed' });
	});

	test('persists retry linkage without generated fix content', async () => {
		const store = new AgentFileStore(directory);
		const manager = new AgentJobManager({
			...dependencies,
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: false, summary: 'failed' }),
		}, { jobStore: store });
		const original = manager.createJob({ ...finding, id: 'ci-retry' }, { candidateWorkspaceRoot: directory });
		await waitForStatus(manager, original.id, 'verification_failed');
		const retry = manager.retryJob(original.id, { candidateWorkspaceRoot: directory });
		await waitForStatus(manager, retry.id, 'verification_failed');

		const restored = new AgentJobManager(dependencies, { jobStore: store });
		const restoredRetry = restored.getJob(retry.id);
		assert.strictEqual(restoredRetry.retryOf, original.id);
		assert.strictEqual(restoredRetry.attempt, 2);
		assert.strictEqual(restoredRetry.fix, undefined);
		const payload = JSON.parse(fs.readFileSync(path.join(directory, 'agent-jobs.json'), 'utf8')) as {
			jobs: Array<Record<string, unknown>>;
		};
		const persistedRetry = payload.jobs.find(job => job.id === retry.id);
		assert.strictEqual(persistedRetry?.retryOf, original.id);
		assert.strictEqual(persistedRetry?.attempt, 2);
		assert.strictEqual(persistedRetry?.fix, undefined);
	});

	test('updates persistence when the store is toggled', async () => {
		const store = new AgentFileStore(directory);
		const manager = new AgentJobManager(dependencies);
		const first = manager.createJob(finding, { candidateWorkspaceRoot: directory });
		await waitForTerminal(manager, first.id);

		manager.setJobStore(store);
		const second = manager.createJob(finding, { candidateWorkspaceRoot: directory });
		await waitForTerminal(manager, second.id);
		assert.deepStrictEqual(store.loadJobs().map(job => job.id), [first.id, second.id]);

		manager.setJobStore(undefined);
		const third = manager.createJob(finding, { candidateWorkspaceRoot: directory });
		await waitForTerminal(manager, third.id);
		assert.deepStrictEqual(store.loadJobs().map(job => job.id), [first.id, second.id]);
	});

	test('round-trips evaluation runs and falls back when JSON is corrupt', () => {
		const store = new AgentFileStore(directory);
		const run = makeRun('ollama');
		store.saveEvaluationRuns([run]);
		assert.deepStrictEqual(new AgentFileStore(directory).loadEvaluationRuns(), [run]);

		fs.writeFileSync(path.join(directory, 'agent-jobs.json'), '{not json');
		fs.writeFileSync(path.join(directory, 'agent-evaluation-runs.json'), '{not json');
		assert.deepStrictEqual(store.loadJobs(), []);
		assert.deepStrictEqual(store.loadEvaluationRuns(), []);
	});

	test('deduplicates primary and fallback evaluation runs', async () => {
		const primary = makeRun('primary');
		const fallback = makeRun('fallback');
		const provider = createEvaluationRunProvider(async () => [primary], () => [primary, fallback]);
		assert.deepStrictEqual(await provider(), [primary, fallback]);

		const fallbackProvider = createEvaluationRunProvider(async () => {
			throw new Error('primary unavailable');
		}, () => [fallback]);
		assert.deepStrictEqual(await fallbackProvider(), [fallback]);
	});
});
