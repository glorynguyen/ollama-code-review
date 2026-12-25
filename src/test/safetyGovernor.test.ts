import * as assert from 'assert';
import type { AgentJob, AgentJobStatus } from '../core/agentJobs';
import type { ReviewRolloutEvaluatorInput } from '../core/reviewRolloutEvaluator';
import {
	buildSafetyGovernor,
	formatSafetyGovernorSummary,
	type SafetyActionRequest,
} from '../core/safetyGovernor';

function makeJob(
	id: string,
	status: AgentJobStatus,
	findingId = `ci-${id}`,
	overrides: Partial<AgentJob> = {},
): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		...overrides,
	};
}

function at(job: AgentJob, second: number): AgentJob {
	job.createdAt = `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;
	job.updatedAt = job.createdAt;
	return job;
}

function makeApplied(id: string, findingId: string, testFirst = false): AgentJob {
	return makeJob(id, 'applied', findingId, {
		verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		postApplyVerification: { ran: true, passed: true, summary: 'raw-post-apply-secret' },
		...(testFirst ? {
			testFirst: {
				testFile: 'src/private.test.ts',
				preFix: { ran: true, passed: false },
				postFix: { ran: true, passed: true },
			},
		} : {}),
	});
}

function rolloutAction(
	job: AgentJob,
	evaluation: Record<string, unknown> = {},
	usage?: { runsCompleted: number },
): SafetyActionRequest {
	const input: ReviewRolloutEvaluatorInput = {
		baseline: {
			totalCases: 4,
			totalExpected: 10,
			recall: 0.8,
			falsePositiveRate: 0.1,
			anchorAccuracy: 0.9,
			averageScore: 0.7,
			cases: [{ error: 'raw-baseline-case' }],
		} as never,
		candidate: {
			id: 'candidate-a',
			totalCases: 4,
			totalExpected: 10,
			recall: 0.85,
			falsePositiveRate: 0.05,
			anchorAccuracy: 0.95,
			averageScore: 0.9,
			cases: [{ error: 'raw-candidate-case' }],
		} as never,
		rollout: { sampleSize: 5, schedule: { maxRuns: 3 } },
		evaluation: {
			runId: 'run-1',
			jobId: job.id,
			findingId: job.finding.id,
			status: 'completed',
			sampleSize: 5,
			totalExpected: 10,
			recall: 0.88,
			falsePositiveRate: 0.04,
			anchorAccuracy: 0.94,
			averageScore: 0.9,
			...evaluation,
		} as never,
	};
	return {
		id: 'rollout-1',
		type: 'rollout',
		jobId: job.id,
		rollout: input,
		...(usage ? { usage } : {}),
	};
}

suite('Agentic Review Safety Governor Test Suite', () => {
	test('allows one bounded CI retry with approval and excludes raw job content', () => {
		const job = makeJob('job-retry', 'verification_failed', 'ci-retry', {
			verification: { ran: true, passed: false, summary: 'raw-verification-secret' },
			fix: { code: 'generated-fix-secret' },
			error: 'raw-runtime-secret',
		});
		const plan = buildSafetyGovernor({
			jobs: [job],
			actions: [{ id: 'retry-1', type: 'retry', jobId: job.id }],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.actions[0].decision, 'allow_with_approval');
		assert.strictEqual(plan.actions[0].validation, 'explicit_approval');
		assert.deepStrictEqual(plan.actions[0].usage, { attempts: 1, maxAttempts: 2 });
		assert.strictEqual(plan.metrics.retryAttempts, 1);
		assert.strictEqual(plan.approval.retry, false);
		assert.strictEqual(plan.approval.apply, false);
		assert.match(formatSafetyGovernorSummary(plan), /Read-only safety governance/);
		const serialized = JSON.stringify(plan);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'generated-fix-secret', 'raw-runtime-secret']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
	});

	test('blocks retry when budget, active history, or cancellation gates fail', () => {
		const first = makeJob('job-first', 'verification_failed', 'ci-shared');
		const second = at(makeJob('job-second', 'verification_failed', 'ci-shared', {
			retryOf: first.id,
			attempt: 2,
		}), 1);
		const exhausted = buildSafetyGovernor({
			jobs: [first, second],
			actions: [{ id: 'retry-exhausted', type: 'retry', jobId: second.id }],
		});
		assert.strictEqual(exhausted.actions[0].decision, 'block');
		assert.match(exhausted.actions[0].reason, /budget/);

		const active = makeJob('job-active', 'running', 'ci-active');
		const pending = buildSafetyGovernor({
			jobs: [active],
			actions: [{ id: 'retry-active', type: 'retry', jobId: active.id }],
		});
		assert.strictEqual(pending.actions[0].decision, 'block');

		const cancelled = makeJob('job-cancelled', 'cancelled', 'ci-cancelled');
		const blocked = buildSafetyGovernor({
			jobs: [cancelled],
			actions: [{ id: 'retry-cancelled', type: 'retry', jobId: cancelled.id }],
		});
		assert.strictEqual(blocked.actions[0].decision, 'block');
	});

	test('allows aggregate test-first learning and keeps incomplete evidence in manual review', () => {
		const first = makeJob('job-first', 'no_fix', 'ci-first');
		const second = at(makeJob('job-second', 'no_fix', 'ci-second'), 1);
		const allowed = buildSafetyGovernor({
			jobs: [first, second],
			actions: [{ id: 'test-first-1', type: 'test_first', findingId: first.finding.id }],
		});
		assert.strictEqual(allowed.actions[0].decision, 'allow_with_approval');
		assert.deepStrictEqual(allowed.actions[0].usage, { attempts: 1, maxAttempts: 2 });

		const incomplete = makeJob('job-incomplete', 'verification_failed', 'ci-incomplete', {
			testFirst: {
				testFile: 'src/private.test.ts',
				preFix: { ran: true, passed: false },
			},
		});
		const manual = buildSafetyGovernor({
			jobs: [incomplete],
			actions: [{ id: 'test-first-manual', type: 'test_first', jobId: incomplete.id }],
		});
		assert.strictEqual(manual.actions[0].decision, 'manual_review');
		assert.strictEqual(manual.actions[0].validation, 'manual_review');
	});

	test('allows apply only after passed pre-apply verification and preserves test-first gates', () => {
		const job = makeJob('job-apply', 'approval_required', 'ci-apply', {
			verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		});
		const plan = buildSafetyGovernor({
			jobs: [job],
			actions: [{ id: 'apply-1', type: 'apply', jobId: job.id }],
		});
		assert.strictEqual(plan.actions[0].decision, 'allow_with_approval');
		assert.deepStrictEqual(plan.actions[0].usage, { attempts: 1, applied: 0, maxApplied: 1 });
		assert.strictEqual(job.status, 'approval_required');

		const incomplete = makeJob('job-test-apply', 'approval_required', 'ci-test-apply', {
			verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
			testFirst: {
				testFile: 'src/private.test.ts',
				preFix: { ran: true, passed: false },
			},
		});
		const manual = buildSafetyGovernor({
			jobs: [incomplete],
			actions: [{ id: 'apply-manual', type: 'apply', jobId: incomplete.id }],
		});
		assert.strictEqual(manual.actions[0].decision, 'manual_review');

		const denied = makeJob('job-denied', 'approval_required', 'ci-denied', {
			approved: false,
			verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		});
		const blocked = buildSafetyGovernor({
			jobs: [denied],
			actions: [{ id: 'apply-denied', type: 'apply', jobId: denied.id }],
		});
		assert.strictEqual(blocked.actions[0].decision, 'block');
	});

	test('allows rollout promotion only with verified applied dependency and aggregate canary evidence', () => {
		const applied = makeApplied('job-applied', 'ci-rollout');
		const plan = buildSafetyGovernor({
			jobs: [applied],
			actions: [rolloutAction(applied)],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.actions[0].decision, 'allow_with_approval');
		assert.strictEqual(plan.actions[0].validation, 'benchmark');
		assert.strictEqual(plan.actions[0].runId, 'run-1');
		assert.strictEqual(plan.actions[0].candidateId, 'candidate-a');
		assert.deepStrictEqual(plan.actions[0].usage, {
			runsCompleted: 0,
			maxRuns: 3,
			canarySamples: 5,
			maxCanarySamples: 5,
		});
		assert.strictEqual(plan.metrics.rolloutRuns, 0);
		assert.strictEqual(plan.metrics.canarySamples, 5);
		assert.strictEqual(plan.approval.rollout, false);
		const serialized = JSON.stringify(plan);
		for (const secret of ['raw-verification-secret', 'raw-post-apply-secret', 'raw-baseline-case', 'raw-candidate-case', 'private finding text']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
	});

	test('blocks insufficient rollout evidence and exhausted run budgets, and routes rollback to manual review', () => {
		const applied = makeApplied('job-applied', 'ci-rollout');
		const running = buildSafetyGovernor({
			jobs: [applied],
			actions: [rolloutAction(applied, { status: 'running' })],
		});
		assert.strictEqual(running.actions[0].decision, 'block');

		const exhausted = buildSafetyGovernor({
			jobs: [applied],
			actions: [rolloutAction(applied, {}, { runsCompleted: 3 })],
		});
		assert.strictEqual(exhausted.actions[0].decision, 'block');
		assert.match(exhausted.actions[0].reason, /budget/);

		const rollback = buildSafetyGovernor({
			jobs: [applied],
			actions: [rolloutAction(applied, { recall: 0.5 })],
		});
		assert.strictEqual(rollback.actions[0].decision, 'manual_review');
		assert.strictEqual(rollback.actions[0].validation, 'manual_review');

		const invalidApplied = makeApplied('job-invalid-applied', 'ci-invalid-applied');
		invalidApplied.postApplyVerification = { ran: true, passed: false, summary: 'raw-post-apply-secret' };
		const invalid = buildSafetyGovernor({
			jobs: [invalidApplied],
			actions: [rolloutAction(invalidApplied)],
		});
		assert.strictEqual(invalid.actions[0].decision, 'manual_review');
	});

	test('keeps aggregate approval required when another action is blocked', () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const active = makeJob('job-active', 'running', 'ci-active');
		const plan = buildSafetyGovernor({
			jobs: [retry, active],
			actions: [
				{ id: 'retry-allowed', type: 'retry', jobId: retry.id },
				{ id: 'retry-blocked', type: 'retry', jobId: active.id },
			],
		});
		assert.strictEqual(plan.status, 'blocked');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.metrics.allowWithApproval, 1);
		assert.strictEqual(plan.metrics.block, 1);
	});

	test('blocks rollout when a later active remediation job exists', () => {
		const applied = makeApplied('job-applied', 'ci-rollout');
		const later = at(makeJob('job-later', 'running', applied.finding.id), 1);
		const plan = buildSafetyGovernor({
			jobs: [applied, later],
			actions: [rolloutAction(applied)],
		});
		assert.strictEqual(plan.actions[0].decision, 'block');
		assert.match(plan.actions[0].reason, /latest verified applied/);
	});

	test('enforces explicit verified-applied dependencies', () => {
		const target = makeJob('job-target', 'verification_failed', 'ci-target');
		const dependency = makeApplied('job-dependency', 'ci-dependency');
		const allowed = buildSafetyGovernor({
			jobs: [target, dependency],
			actions: [{ id: 'retry-dependency', type: 'retry', jobId: target.id, dependsOn: [dependency.id] }],
		});
		assert.strictEqual(allowed.actions[0].decision, 'allow_with_approval');

		const active = makeJob('job-active-dependency', 'running', 'ci-active-dependency');
		const blocked = buildSafetyGovernor({
			jobs: [target, active],
			actions: [{ id: 'retry-blocked-dependency', type: 'retry', jobId: target.id, dependsOn: [active.id] }],
		});
		assert.strictEqual(blocked.actions[0].decision, 'block');
	});

	test('bounds actions and handles empty governance input', () => {
		const actions = Array.from({ length: 25 }, (_, index) => ({
			id: `action-${index}`,
			type: 'retry' as const,
			jobId: `missing-${index}`,
		}));
		const plan = buildSafetyGovernor({ actions });
		assert.strictEqual(plan.actions.length, 20);
		assert.strictEqual(plan.metrics.totalActions, 20);
		assert.strictEqual(plan.metrics.manualReview, 20);
		assert.ok(plan.actions.every(action => action.decision === 'manual_review'));

		const empty = buildSafetyGovernor();
		assert.strictEqual(empty.status, 'none');
		assert.deepStrictEqual(empty.actions, []);
		assert.strictEqual(empty.requiresApproval, false);
		assert.strictEqual(empty.approval.providerCalls, false);
	});
});
