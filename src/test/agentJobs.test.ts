import * as assert from 'assert';
import {
	AgentJobError,
	AgentJobManager,
	type AgentJob,
	type AgentJobContext,
	type AgentJobStatus,
} from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import { createAgentJobRuntime } from '../agent/jobRuntime';

const finding: AgentLoopFinding = {
	id: 'finding-1',
	message: 'SQL injection',
	file: 'src/db.ts',
	line: 2,
};

const context = { candidateWorkspaceRoot: '/tmp/candidate' };

function deferred<T>(): { promise: Promise<T>; resolve(value: T | PromiseLike<T>): void } {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>(resolver => {
		resolve = resolver;
	});
	return { promise, resolve };
}

async function waitForFinishedJob(manager: AgentJobManager, id: string): Promise<AgentJob> {
	const deadline = Date.now() + 1000;
	while (Date.now() < deadline) {
		const job = manager.getJob(id);
		if (!['queued', 'running', 'approval_required'].includes(job.status) && job.steps.length > 0) {
			return job;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${id} to finish`);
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

suite('Verified Agent Job Test Suite', () => {
	test('waits for explicit approval before applying a verified fix', async () => {
		const events: string[] = [];
		const manager = new AgentJobManager({
			generateFix: async () => {
				events.push('generate');
				return { code: 'fixed' };
			},
			verifyFix: async () => {
				events.push('verify');
				return { ran: true, passed: true, summary: 'passed' };
			},
			applyFix: async () => {
				events.push('apply');
			},
		});
		const created = manager.createJob(finding, context);
		const waiting = await waitForStatus(manager, created.id, 'approval_required');
		assert.deepStrictEqual(events, ['generate', 'verify']);
		assert.deepStrictEqual(waiting.fix, { code: 'fixed' });

		manager.approveJob(created.id);
		const applied = await waitForStatus(manager, created.id, 'applied');
		assert.deepStrictEqual(events, ['generate', 'verify', 'apply']);
		assert.strictEqual(applied.approved, true);
	});

	test('does not request approval when verification fails', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: false, summary: 'failed' }),
			applyFix: async () => assert.fail('apply must not run'),
		});
		const created = manager.createJob(finding, context);
		const failed = await waitForStatus(manager, created.id, 'verification_failed');
		assert.strictEqual(failed.approved, undefined);
		assert.throws(
			() => manager.approveJob(created.id),
			(error: unknown) => error instanceof AgentJobError && error.code === 'NOT_WAITING_FOR_APPROVAL',
		);
	});

	test('denies approval without applying the fix', async () => {
		const events: string[] = [];
		const manager = new AgentJobManager({
			generateFix: async () => {
				events.push('generate');
				return { code: 'fixed' };
			},
			verifyFix: async () => {
				events.push('verify');
				return { ran: true, passed: true, summary: 'passed' };
			},
			applyFix: async () => {
				events.push('apply');
			},
		});
		const created = manager.createJob(finding, context);
		await waitForStatus(manager, created.id, 'approval_required');
		manager.denyJob(created.id);
		const denied = await waitForStatus(manager, created.id, 'approval_denied');
		assert.strictEqual(denied.approved, false);
		assert.deepStrictEqual(events, ['generate', 'verify']);
	});

	test('cancellation prevents a pending apply', async () => {
		let applied = false;
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => {
				applied = true;
			},
		});
		const created = manager.createJob(finding, context);
		await waitForStatus(manager, created.id, 'approval_required');
		manager.cancelJob(created.id);
		const cancelled = await waitForStatus(manager, created.id, 'cancelled');
		assert.strictEqual(cancelled.status, 'cancelled');
		assert.strictEqual(applied, false);
	});

	test('stores post-apply evidence and a terminal failure status', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => undefined,
			verifyAppliedFix: async () => ({ ran: true, passed: false, summary: 'post-apply failed' }),
		});
		const created = manager.createJob(finding, context);
		await waitForStatus(manager, created.id, 'approval_required');
		manager.approveJob(created.id);
		const result = await waitForStatus(manager, created.id, 'post_apply_verification_failed');
		assert.deepStrictEqual(result.postApplyVerification, { ran: true, passed: false, summary: 'post-apply failed' });
		assert.deepStrictEqual(result.verification, { ran: true, passed: true, summary: 'passed' });
		assert.deepStrictEqual(result.steps.at(-1), { stage: 'post_apply_verify', status: 'failed' });
	});

	test('requires a host apply callback after approval', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
		});
		const created = manager.createJob(finding, context);
		await waitForStatus(manager, created.id, 'approval_required');
		manager.approveJob(created.id);
		const result = await waitForStatus(manager, created.id, 'apply_unavailable');
		assert.strictEqual(result.status, 'apply_unavailable');
	});

	test('does not start verification after cancellation during generation', async () => {
		const generation = deferred<{ code: string }>();
		const generationStarted = deferred<undefined>();
		let verifyCalled = false;
		let applyCalled = false;
		const manager = new AgentJobManager({
			generateFix: async () => {
				generationStarted.resolve(undefined);
				return generation.promise;
			},
			verifyFix: async () => {
				verifyCalled = true;
				return { ran: true, passed: true, summary: 'passed' };
			},
			applyFix: async () => {
				applyCalled = true;
			},
		});
		const created = manager.createJob(finding, context);
		await generationStarted.promise;
		manager.cancelJob(created.id);
		generation.resolve({ code: 'fixed' });
		const cancelled = await waitForFinishedJob(manager, created.id);
		assert.strictEqual(cancelled.status, 'cancelled');
		assert.strictEqual(verifyCalled, false);
		assert.strictEqual(applyCalled, false);
	});

	test('creates a linked CI retry with fresh verification and explicit approval', async () => {
		const events: string[] = [];
		const contexts: AgentJobContext[] = [];
		let verificationCalls = 0;
		const manager = new AgentJobManager({
			generateFix: async (_finding, context) => {
				events.push('generate');
				contexts.push(context);
				return { code: 'fixed' };
			},
			verifyFix: async () => {
				events.push('verify');
				verificationCalls += 1;
				return { ran: true, passed: verificationCalls > 1, summary: verificationCalls > 1 ? 'passed' : 'failed' };
			},
			applyFix: async () => {
				events.push('apply');
			},
		});
		const original = manager.createJob({ ...finding, id: 'ci-retry' }, context);
		await waitForStatus(manager, original.id, 'verification_failed');
		const retry = manager.retryJob(original.id, context);
		assert.strictEqual(retry.retryOf, original.id);
		assert.strictEqual(retry.attempt, 2);
		await waitForStatus(manager, retry.id, 'approval_required');
		assert.deepStrictEqual(contexts[1].retry, {
			previousJobId: original.id,
			attempt: 2,
			previousStatus: 'verification_failed',
		});
		assert.strictEqual('fix' in contexts[1], false);
		assert.throws(
			() => manager.retryJob(original.id, context),
			(error: unknown) => error instanceof AgentJobError && error.code === 'RETRY_NOT_ALLOWED',
		);
		manager.approveJob(retry.id);
		const applied = await waitForStatus(manager, retry.id, 'applied');
		assert.strictEqual(applied.retryOf, original.id);
		assert.deepStrictEqual(events, ['generate', 'verify', 'generate', 'verify', 'apply']);
		assert.strictEqual(manager.getJob(original.id).status, 'verification_failed');
	});

	test('rejects retries for non-CI jobs and attempts beyond the limit', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: false, summary: 'failed' }),
			applyFix: async () => assert.fail('apply must not run'),
		});
		const regular = manager.createJob(finding, context);
		await waitForStatus(manager, regular.id, 'verification_failed');
		assert.throws(
			() => manager.retryJob(regular.id, context),
			(error: unknown) => error instanceof AgentJobError && error.code === 'RETRY_NOT_ALLOWED',
		);

		const original = manager.createJob({ ...finding, id: 'ci-limit' }, context);
		await waitForStatus(manager, original.id, 'verification_failed');
		const retry = manager.retryJob(original.id, context);
		await waitForStatus(manager, retry.id, 'verification_failed');
		for (const id of [original.id, retry.id]) {
			assert.throws(
				() => manager.retryJob(id, context),
				(error: unknown) => error instanceof AgentJobError && error.code === 'RETRY_NOT_ALLOWED',
			);
		}
	});

	test('does not retry a post-apply verification failure', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => {},
			verifyAppliedFix: async () => ({ ran: true, passed: false, summary: 'post-apply failed' }),
		});
		const original = manager.createJob({ ...finding, id: 'ci-post-apply' }, context);
		await waitForStatus(manager, original.id, 'approval_required');
		manager.approveJob(original.id);
		await waitForStatus(manager, original.id, 'post_apply_verification_failed');
		assert.throws(
			() => manager.retryJob(original.id, context),
			(error: unknown) => error instanceof AgentJobError && error.code === 'RETRY_NOT_ALLOWED',
		);
	});

	test('runtime adapter uses the existing verification boundary', async () => {
		const manager = createAgentJobRuntime<{ code: string }>({
			generateFix: async () => ({ code: 'fixed' }),
			autoDetect: false,
		});
		const created = manager.createJob(finding, context);
		const result = await waitForStatus(manager, created.id, 'verification_unavailable');
		assert.strictEqual(result.verification?.ran, false);
	});
});
