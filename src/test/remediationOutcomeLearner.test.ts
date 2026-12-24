import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import {
	buildRemediationOutcomeLearning,
	formatRemediationOutcomeLearningSummary,
} from '../core/remediationOutcomeLearner';
import { getRemediationOutcomeLearning } from '../agent/remediationOutcomeLearner';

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

function makeApplied(id: string, findingId = `ci-${id}`, testFirst = false): AgentJob {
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

function at(job: AgentJob, second: number): AgentJob {
	job.createdAt = `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;
	job.updatedAt = job.createdAt;
	return job;
}

suite('Agentic Remediation Outcome Learner Test Suite', () => {
	test('recommends a bounded CI retry without exposing raw job content', () => {
		const job = makeJob('job-1', 'verification_failed');
		job.fix = { code: 'generated-fix-secret' };
		job.verification = { ran: true, passed: false, summary: 'raw-verification-secret' };
		job.error = 'raw-runtime-secret';
		const plan = buildRemediationOutcomeLearning({ jobs: [job] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.actions[0].recommendation, 'retry_with_approval');
		assert.strictEqual(plan.actions[0].recommendedTool, 'retry_agent_job');
		assert.strictEqual(plan.metrics.retryRecommended, 1);
		assert.strictEqual(plan.approval.retry, false);
		assert.strictEqual(plan.approval.testFirst, false);
		assert.strictEqual(plan.approval.apply, false);
		const serialized = JSON.stringify(plan);
		for (const secret of ['private finding text', 'src/private.ts', 'generated-fix-secret', 'raw-verification-secret', 'raw-runtime-secret']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
		assert.match(formatRemediationOutcomeLearningSummary(plan), /Read-only outcome learning/);
	});

	test('keeps manual review after the bounded CI retry attempt', () => {
		const first = makeJob('job-1', 'verification_failed', 'ci-shared');
		const second = at(makeJob('job-2', 'verification_failed', 'ci-shared', {
			retryOf: first.id,
			attempt: 2,
		}), 1);
		const plan = buildRemediationOutcomeLearning({ jobs: [first, second] });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendation, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendedTool, undefined);
		assert.strictEqual(plan.metrics.retryRecommended, 0);
	});

	test('learns an approval-gated test-first pattern from repeated aggregate failures', () => {
		const first = makeJob('job-1', 'no_fix', 'ci-first');
		const second = at(makeJob('job-2', 'no_fix', 'ci-second'), 1);
		const plan = buildRemediationOutcomeLearning({ jobs: [first, second] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.metrics.testFirstRecommended, 2);
		assert.strictEqual(plan.actions.length, 2);
		assert.ok(plan.actions.every(action => action.recommendation === 'test_first_with_approval'
			&& action.recommendedTool === 'create_test_first_job'));
		assert.strictEqual(plan.patterns.length, 1);
		assert.strictEqual(plan.patterns[0].failureStage, 'generate');
		assert.strictEqual(plan.patterns[0].outcomes, 2);
		assert.strictEqual(plan.patterns[0].recommendation, 'test_first_with_approval');
		assert.strictEqual(plan.approval.testFirst, false);
		assert.strictEqual(JSON.stringify(plan).includes('private finding text'), false);
	});

	test('does not recommend test-first when the aggregate pattern has sufficient recovery', () => {
		const failed = makeJob('job-failed', 'no_fix', 'ci-generate-failed');
		const previous = at(makeJob('job-previous', 'no_fix', 'ci-generate-recovered'), 1);
		const recovered = at(makeApplied('job-recovered', 'ci-generate-recovered'), 2);
		const plan = buildRemediationOutcomeLearning({ jobs: [failed, previous, recovered] });
		assert.strictEqual(plan.metrics.testFirstRecommended, 0);
		assert.strictEqual(plan.patterns.length, 1);
		assert.strictEqual(plan.patterns[0].recoveryRate, 0.5);
		assert.strictEqual(plan.patterns[0].recommendation, 'monitor');
		assert.strictEqual(plan.findings.find(finding => finding.findingId === 'ci-generate-failed')?.recommendation, 'manual_review');
	});

	test('keeps test-first failures in manual review and recognizes valid red/green recovery', () => {
		const failed = makeJob('job-test-failed', 'verification_failed', 'ci-test-first', {
			testFirst: {
				testFile: 'src/private.test.ts',
				preFix: { ran: true, passed: false },
			},
		});
		const failedPlan = buildRemediationOutcomeLearning({ jobs: [failed] });
		assert.strictEqual(failedPlan.status, 'manual_review');
		assert.strictEqual(failedPlan.actions[0].recommendation, 'manual_review');
		assert.strictEqual(failedPlan.actions[0].recommendedTool, undefined);
		assert.strictEqual(failedPlan.metrics.testFirstEvidenceIncomplete, 1);
		assert.strictEqual(JSON.stringify(failedPlan).includes('src/private.test.ts'), false);

		const first = makeJob('job-ci-failed', 'verification_failed', 'ci-shared');
		const recovered = at(makeApplied('job-test-applied', 'ci-shared', true), 1);
		const recoveredPlan = buildRemediationOutcomeLearning({ jobs: [first, recovered] });
		assert.strictEqual(recoveredPlan.status, 'monitor');
		assert.strictEqual(recoveredPlan.findings[0].outcome, 'recovered');
		assert.strictEqual(recoveredPlan.findings[0].recommendation, 'monitor');
		assert.strictEqual(recoveredPlan.metrics.recoveredFindings, 1);
		assert.strictEqual(recoveredPlan.metrics.recoveryRate, 1);
		assert.strictEqual(recoveredPlan.metrics.testFirstEvidenceComplete, 1);
		assert.strictEqual(recoveredPlan.actions.length, 0);
	});

	test('preserves pending, approval, and cancellation gates', () => {
		const pending = buildRemediationOutcomeLearning({ jobs: [makeJob('job-running', 'running')] });
		assert.strictEqual(pending.status, 'monitor');
		assert.strictEqual(pending.findings[0].outcome, 'pending');
		assert.strictEqual(pending.actions.length, 0);

		const approval = buildRemediationOutcomeLearning({ jobs: [makeJob('job-approval', 'approval_required')] });
		assert.strictEqual(approval.status, 'manual_review');
		assert.strictEqual(approval.findings[0].outcome, 'approval_required');
		assert.strictEqual(approval.actions[0].recommendation, 'manual_review');

		const cancelled = buildRemediationOutcomeLearning({ jobs: [makeJob('job-cancelled', 'cancelled')] });
		assert.strictEqual(cancelled.status, 'manual_review');
		assert.strictEqual(cancelled.findings[0].outcome, 'cancelled');
		assert.strictEqual(cancelled.actions[0].recommendation, 'manual_review');
	});

	test('counts post-apply failures without returning verification output', () => {
		const job = makeJob('job-post-apply', 'post_apply_verification_failed', 'ci-post-apply', {
			postApplyVerification: { ran: true, passed: false, summary: 'private post-apply output' },
		});
		const plan = buildRemediationOutcomeLearning({ jobs: [job] });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.findings[0].outcome, 'failed');
		assert.strictEqual(plan.findings[0].failureStage, 'post_apply_verification');
		assert.strictEqual(plan.metrics.postApplyVerificationFailed, 1);
		assert.strictEqual(plan.findings[0].verification.postApplyFailed, 1);
		assert.strictEqual(JSON.stringify(plan).includes('private post-apply output'), false);
	});

	test('does not learn a pattern from insufficient singleton evidence', () => {
		const plan = buildRemediationOutcomeLearning({
			jobs: [
				makeJob('job-generate', 'no_fix', 'ci-generate'),
				makeJob('job-post', 'post_apply_verification_failed', 'ci-post'),
			],
		});
		assert.strictEqual(plan.patterns.length, 0);
		assert.strictEqual(plan.omittedPatterns, 2);
		assert.strictEqual(plan.metrics.testFirstRecommended, 0);
	});

	test('loads bounded finding history through the manager adapter', () => {
		const jobs = Array.from({ length: 25 }, (_, index) => at(makeJob(
			`job-${index}`,
			'verification_failed',
			'ci-shared',
		), index));
		const manager = {
			listJobs: () => jobs,
			getJob: (id: string) => jobs.find(job => job.id === id)!,
		} as unknown as AgentJobManager;
		const plan = getRemediationOutcomeLearning(manager, { jobIds: [jobs[0].id] });
		assert.strictEqual(plan.metrics.totalJobs, 20);
		assert.strictEqual(plan.findings[0].jobIds.length, 20);
		assert.throws(() => getRemediationOutcomeLearning(manager, { jobIds: [jobs[0].id, jobs[0].id] }), /unique/);
	});

	test('rejects unrelated selections and handles empty history', () => {
		const job = makeJob('job-general', 'applied', 'general-finding');
		const manager = {
			listJobs: () => [job],
			getJob: () => job,
		} as unknown as AgentJobManager;
		assert.throws(() => getRemediationOutcomeLearning(manager, { jobIds: [job.id] }), /CI remediation or test-first/);
		const empty = buildRemediationOutcomeLearning({ jobs: [] });
		assert.strictEqual(empty.status, 'none');
		assert.strictEqual(empty.metrics.totalJobs, 0);
		assert.deepStrictEqual(empty.actions, []);
	});
});
