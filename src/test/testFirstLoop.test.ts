import * as assert from 'assert';
import { AgentJobManager, type AgentJobContext, type AgentJobStatus, type AgentJobStore } from '../core/agentJobs';
import type { AgentLoopFinding, AgentLoopVerificationResult } from '../core/agentLoop';
import { runTestFirstAgentLoop, type TestFirstLoopDependencies } from '../core/testFirstLoop';
import { buildCiRemediationFeedback } from '../core/ciRemediationFeedback';
import { getCiRemediationStatus } from '../agent/ciRemediation';

const finding: AgentLoopFinding = {
	id: 'test-first-finding',
	message: 'Regression',
	file: 'src/example.ts',
	line: 1,
};

const context: AgentJobContext = { candidateWorkspaceRoot: '/tmp' };

function verification(passed: boolean, summary = 'result'): AgentLoopVerificationResult {
	return { ran: true, passed, summary };
}

function makeDependencies(overrides: Partial<TestFirstLoopDependencies<unknown, AgentJobContext>> = {}): TestFirstLoopDependencies<unknown, AgentJobContext> {
	return {
		generateTest: async () => ({ filePath: 'src/example.test.ts', code: 'test code' }),
		runTest: async (_artifact, phase) => verification(phase === 'post_fix'),
		generateFix: async () => ({ code: 'fixed' }),
		verifyFix: async () => verification(true, 'verified'),
		applyFix: async () => {},
		applyTest: async () => {},
		requestApproval: async () => true,
		...overrides,
	};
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

suite('Test-First Agent Loop Test Suite', () => {
	test('requires red before fix and green after fix before approval and apply', async () => {
		const phases: string[] = [];
		let testContext: unknown;
		let applied = 0;
		let testApplied = 0;
		const dependencies = makeDependencies({
			runTest: async (_artifact, phase) => {
				phases.push(phase);
				return verification(phase === 'post_fix', `raw-${phase}`);
			},
			generateFix: async (_finding, currentContext) => {
				testContext = currentContext.testFirst;
				return { code: 'fixed' };
			},
			applyFix: async () => { applied += 1; },
			applyTest: async () => { testApplied += 1; },
		});
		const result = await runTestFirstAgentLoop(finding, context, dependencies);
		assert.strictEqual(result.status, 'applied');
		assert.deepStrictEqual(phases, ['pre_fix', 'post_fix']);
		assert.strictEqual(result.testFirst?.preFix.passed, false);
		assert.strictEqual(result.testFirst?.postFix?.passed, true);
		assert.strictEqual(JSON.stringify(result.testFirst).includes('raw-'), false);
		assert.strictEqual((testContext as { testCode?: string }).testCode, 'test code');
		assert.strictEqual(applied, 1);
		assert.strictEqual(testApplied, 1);
	});

	test('stops before fix generation when the regression test passes before the fix', async () => {
		let generateCalls = 0;
		const result = await runTestFirstAgentLoop(finding, context, makeDependencies({
			runTest: async () => verification(true),
			generateFix: async () => {
				generateCalls += 1;
				return { code: 'fixed' };
			},
		}));
		assert.strictEqual(result.status, 'verification_failed');
		assert.strictEqual(generateCalls, 0);
		assert.strictEqual(result.testFirst?.preFix.passed, true);
	});

	test('does not request approval when the post-fix regression test fails', async () => {
		let approvalCalls = 0;
		let applyCalls = 0;
		const result = await runTestFirstAgentLoop(finding, context, makeDependencies({
			runTest: async (_artifact, phase) => verification(phase === 'pre_fix' ? false : false),
			requestApproval: async () => {
				approvalCalls += 1;
				return true;
			},
			applyFix: async () => { applyCalls += 1; },
		}));
		assert.strictEqual(result.status, 'verification_failed');
		assert.strictEqual(result.testFirst?.postFix?.passed, false);
		assert.strictEqual(approvalCalls, 0);
		assert.strictEqual(applyCalls, 0);
	});

	test('does not run the focused post-fix test when ordinary verification fails', async () => {
		const phases: string[] = [];
		let approvalCalls = 0;
		const result = await runTestFirstAgentLoop(finding, context, makeDependencies({
			verifyFix: async () => verification(false),
			runTest: async (_artifact, phase) => {
				phases.push(phase);
				return verification(phase === 'post_fix');
			},
			requestApproval: async () => {
				approvalCalls += 1;
				return true;
			},
		}));
		assert.strictEqual(result.status, 'verification_failed');
		assert.deepStrictEqual(phases, ['pre_fix']);
		assert.strictEqual(approvalCalls, 0);
	});

	test('persists only test-first metadata through the job manager', async () => {
		const stored: unknown[] = [];
		const store: AgentJobStore = {
			loadJobs: () => [],
			saveJobs: jobs => { stored.push(...jobs); },
		};
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => verification(true, 'verified'),
			applyFix: async () => {},
			testFirst: {
				generateTest: async () => ({ filePath: 'src/example.test.ts', code: 'TEST_CODE_SECRET' }),
				runTest: async (_artifact, phase) => verification(phase === 'post_fix', `RAW_${phase}_SECRET`),
			},
		}, { jobStore: store });
		const job = manager.createTestFirstJob(finding, context);
		await waitForStatus(manager, job.id, 'approval_required');
		assert.strictEqual(manager.getJob(job.id).testFirst?.preFix.passed, false);
		manager.approveJob(job.id);
		await waitForStatus(manager, job.id, 'applied');
		assert.strictEqual(stored.length > 0, true);
		const serialized = JSON.stringify(stored);
		assert.strictEqual(serialized.includes('TEST_CODE_SECRET'), false);
		assert.strictEqual(serialized.includes('RAW_'), false);
		assert.strictEqual(serialized.includes('testFirst'), true);
	});

	test('rejects a test artifact that targets the finding source', async () => {
		const result = await runTestFirstAgentLoop(finding, context, makeDependencies({
			generateTest: async () => ({ filePath: 'src/example.ts', code: 'test code' }),
		}));
		assert.strictEqual(result.status, 'error');
		assert.match(result.error ?? '', /invalid test artifact/);
	});

	test('blocks duplicate active jobs and ordinary retries for test-first CI findings', async () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => verification(true),
			applyFix: async () => {},
			testFirst: {
				generateTest: async () => ({ filePath: 'src/example.test.ts', code: 'test code' }),
				runTest: async () => verification(true),
			},
		});
		const ciFinding = { ...finding, id: 'ci-test-first' };
		const job = manager.createTestFirstJob(ciFinding, context);
		assert.throws(() => manager.createTestFirstJob(ciFinding, context), /active job/);
		await waitForStatus(manager, job.id, 'verification_failed');
		assert.throws(() => manager.retryJob(job.id, context), /Only the latest CI/);
		assert.strictEqual(buildCiRemediationFeedback([manager.getJob(job.id)]).totalFindings, 0);
		assert.throws(() => getCiRemediationStatus(manager, [job.id]), /without test-first metadata/);
	});

	test('requires a configured test-first runtime', () => {
		const manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => verification(true),
		});
		assert.throws(() => manager.createTestFirstJob(finding, context), /not configured/);
	});
});
