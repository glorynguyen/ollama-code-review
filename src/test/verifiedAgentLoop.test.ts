import * as assert from 'assert';
import {
	runVerifiedAgentLoop,
	runVerifiedAgentLoopForFindings,
	type AgentLoopDependencies,
	type AgentLoopFinding,
} from '../core';
import { createVerifiedFixLoopVerification } from '../agent/verifiedFixLoop';
import type { SpawnFunction } from '../verification/runner';

interface Fix {
	code: string;
}

interface Context {
	candidateWorkspaceRoot: string;
}

const finding: AgentLoopFinding = {
	id: 'finding-1',
	message: 'SQL injection',
	file: 'src/db.ts',
	line: 2,
};

const context: Context = { candidateWorkspaceRoot: '/tmp/candidate' };

function successfulDependencies(events: string[]): AgentLoopDependencies<Fix, Context> {
	return {
		generateFix: async () => {
			events.push('generate');
			return { code: 'fixed' };
		},
		verifyFix: async () => {
			events.push('verify');
			return { ran: true, passed: true, summary: 'passed' };
		},
		requestApproval: async () => {
			events.push('approval');
			return true;
		},
		applyFix: async () => {
			events.push('apply');
		},
	};
}

suite('Verified Agent Loop Test Suite', () => {
	test('runs generate, verify, approval, and apply in order', async () => {
		const events: string[] = [];
		const result = await runVerifiedAgentLoop(finding, context, successfulDependencies(events));
		assert.strictEqual(result.status, 'applied');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval', 'apply']);
		assert.deepStrictEqual(result.steps.map(step => step.stage), ['generate', 'verify', 'approval', 'apply']);
		assert.strictEqual(result.approved, true);
	});

	test('runs post-apply verification after apply with separate evidence', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.verifyAppliedFix = async () => {
			events.push('post_apply_verify');
			return { ran: true, passed: true, summary: 'post-apply passed' };
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'applied');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval', 'apply', 'post_apply_verify']);
		assert.deepStrictEqual(result.steps.map(step => step.stage), ['generate', 'verify', 'approval', 'apply', 'post_apply_verify']);
		assert.deepStrictEqual(result.postApplyVerification, { ran: true, passed: true, summary: 'post-apply passed' });
		assert.deepStrictEqual(result.verification, { ran: true, passed: true, summary: 'passed' });
	});

	test('reports post-apply verification failure without rolling back the apply', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.verifyAppliedFix = async () => {
			events.push('post_apply_verify');
			return { ran: true, passed: false, summary: 'post-apply failed' };
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'post_apply_verification_failed');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval', 'apply', 'post_apply_verify']);
		assert.deepStrictEqual(result.steps.at(-1), { stage: 'post_apply_verify', status: 'failed' });
		assert.deepStrictEqual(result.postApplyVerification, { ran: true, passed: false, summary: 'post-apply failed' });
	});

	test('keeps an applied result when post-apply verification did not run', async () => {
		const dependencies = successfulDependencies([]);
		dependencies.verifyAppliedFix = async () => ({ ran: false, passed: true, summary: 'disabled' });
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'applied');
		assert.deepStrictEqual(result.steps.at(-1), { stage: 'post_apply_verify', status: 'skipped' });
		assert.deepStrictEqual(result.postApplyVerification, { ran: false, passed: true, summary: 'disabled' });
	});

	test('stores evidence and returns an error when post-apply verification throws', async () => {
		const dependencies = successfulDependencies([]);
		dependencies.verifyAppliedFix = async () => {
			throw new Error('post-apply unavailable');
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'error');
		assert.strictEqual(result.error, 'post-apply unavailable');
		assert.deepStrictEqual(result.steps.at(-1), { stage: 'post_apply_verify', status: 'failed' });
		assert.deepStrictEqual(result.postApplyVerification, { ran: false, passed: false, summary: 'post-apply unavailable' });
	});

	test('does not start post-apply verification when cancelled after apply', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		let applied = false;
		dependencies.applyFix = async () => {
			events.push('apply');
			applied = true;
		};
		dependencies.isCancelled = () => applied;
		dependencies.verifyAppliedFix = async () => {
			events.push('post_apply_verify');
			return { ran: true, passed: true, summary: 'passed' };
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'cancelled');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval', 'apply']);
		assert.strictEqual(result.postApplyVerification, undefined);
	});

	test('does not request approval or apply when verification fails', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.verifyFix = async () => {
			events.push('verify');
			return { ran: true, passed: false, summary: 'failed' };
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'verification_failed');
		assert.deepStrictEqual(events, ['generate', 'verify']);
	});

	test('does not apply when verification did not run', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.verifyFix = async () => {
			events.push('verify');
			return { ran: false, passed: true, summary: 'No commands' };
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'verification_unavailable');
		assert.deepStrictEqual(events, ['generate', 'verify']);
	});

	test('requires approval before apply', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		delete dependencies.requestApproval;
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'approval_required');
		assert.deepStrictEqual(events, ['generate', 'verify']);
	});

	test('does not apply when approval is denied', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.requestApproval = async () => {
			events.push('approval');
			return false;
		};
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'approval_denied');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval']);
	});

	test('does not apply when the apply callback is unavailable', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		delete dependencies.applyFix;
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'apply_unavailable');
		assert.deepStrictEqual(events, ['generate', 'verify', 'approval']);
	});

	test('honors cancellation before generating a fix', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.isCancelled = () => true;
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'cancelled');
		assert.deepStrictEqual(events, []);
	});

	test('stops processing findings after a failed verification by default', async () => {
		const events: string[] = [];
		const dependencies = successfulDependencies(events);
		dependencies.verifyFix = async () => {
			events.push('verify');
			return { ran: true, passed: false, summary: 'failed' };
		};
		const results = await runVerifiedAgentLoopForFindings([finding, { ...finding, id: 'finding-2' }], context, dependencies);
		assert.strictEqual(results.length, 1);
		assert.strictEqual(results[0].status, 'verification_failed');
		assert.deepStrictEqual(events, ['generate', 'verify']);
	});

	test('verification adapter returns no-run result when commands are disabled', async () => {
		const verify = createVerifiedFixLoopVerification<Fix>({ autoDetect: false });
		const result = await verify({ code: 'fixed' }, context);
		assert.strictEqual(result.ran, false);
		assert.strictEqual(result.passed, true);
	});

	test('verification adapter reports spawn failures without executing a shell', async () => {
		const spawnFn = (() => { throw new Error('spawn failed'); }) as SpawnFunction;
		const verify = createVerifiedFixLoopVerification<Fix>({
			configuredCommands: ['not-a-real-command'],
			spawnFn,
		});
		const result = await verify({ code: 'fixed' }, context);
		assert.strictEqual(result.ran, true);
		assert.strictEqual(result.passed, false);
		assert.match(result.results[0].stderr, /spawn failed/);
	});
});
