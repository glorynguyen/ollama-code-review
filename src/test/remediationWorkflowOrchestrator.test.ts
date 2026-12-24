import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import {
	buildRemediationWorkflowOrchestration,
	formatRemediationWorkflowOrchestrationSummary,
	type RemediationWorkflowOrchestratorPlan,
	type RemediationWorkflowStageId,
} from '../core/remediationWorkflowOrchestrator';
import { getRemediationWorkflowOrchestration } from '../agent/remediationWorkflowOrchestrator';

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

function stage(plan: RemediationWorkflowOrchestratorPlan, id: RemediationWorkflowStageId) {
	return plan.stages.find(candidate => candidate.id === id)!;
}

suite('Agentic Remediation Workflow Orchestrator Test Suite', () => {
	test('coordinates CI triage and approval-gated retry without exposing raw job content', () => {
		const job = makeJob('job-1', 'verification_failed');
		job.fix = { code: 'generated-fix-secret' };
		job.verification = { ran: true, passed: false, summary: 'raw-verification-secret' };
		job.error = 'raw-runtime-secret';
		const plan = buildRemediationWorkflowOrchestration({ jobs: [job] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.deepStrictEqual(plan.stages.map(item => item.id), ['triage', 'remediation', 'verification', 'rollout']);
		assert.strictEqual(stage(plan, 'triage').status, 'approval_required');
		assert.strictEqual(stage(plan, 'remediation').status, 'approval_required');
		assert.strictEqual(stage(plan, 'verification').status, 'skipped');
		assert.strictEqual(stage(plan, 'rollout').status, 'skipped');
		assert.strictEqual(plan.actions[0].recommendedTool, 'retry_agent_job');
		assert.strictEqual(plan.approval.jobCreation, false);
		assert.strictEqual(plan.approval.retry, false);
		assert.strictEqual(plan.approval.apply, false);
		const serialized = JSON.stringify(plan);
		assert.strictEqual(serialized.includes('private finding text'), false);
		assert.strictEqual(serialized.includes('generated-fix-secret'), false);
		assert.strictEqual(serialized.includes('raw-verification-secret'), false);
		assert.strictEqual(serialized.includes('raw-runtime-secret'), false);
		assert.match(formatRemediationWorkflowOrchestrationSummary(plan), /Read-only orchestration plan/);
	});

	test('requires manual review after the bounded CI retry attempt', () => {
		const first = makeJob('job-1', 'verification_failed', 'ci-shared');
		const second = makeJob('job-2', 'verification_failed', 'ci-shared', {
			retryOf: first.id,
			attempt: 2,
			createdAt: '2026-01-01T00:00:01.000Z',
			updatedAt: '2026-01-01T00:00:01.000Z',
		});
		const plan = buildRemediationWorkflowOrchestration({ jobs: [first, second] });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(stage(plan, 'triage').status, 'manual_review');
		assert.strictEqual(stage(plan, 'remediation').status, 'skipped');
		assert.strictEqual(stage(plan, 'remediation').validation, 'manual_review');
		assert.strictEqual(stage(plan, 'verification').status, 'skipped');
		assert.strictEqual(plan.actions[0].recommendation, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendedTool, undefined);
	});

	test('preserves approval, pending, and cancellation gates', () => {
		const approval = buildRemediationWorkflowOrchestration({ jobs: [makeJob('job-approval', 'approval_required')] });
		assert.strictEqual(approval.status, 'approval_required');
		assert.strictEqual(stage(approval, 'remediation').status, 'approval_required');
		assert.strictEqual(stage(approval, 'verification').status, 'skipped');

		const pending = buildRemediationWorkflowOrchestration({ jobs: [makeJob('job-running', 'running')] });
		assert.strictEqual(pending.status, 'pending');
		assert.strictEqual(stage(pending, 'remediation').status, 'pending');
		assert.strictEqual(stage(pending, 'rollout').status, 'skipped');

		const cancelled = buildRemediationWorkflowOrchestration({ jobs: [makeJob('job-cancelled', 'cancelled')] });
		assert.strictEqual(cancelled.status, 'cancelled');
		assert.strictEqual(stage(cancelled, 'remediation').status, 'cancelled');
		assert.strictEqual(stage(cancelled, 'verification').status, 'skipped');
		assert.strictEqual(stage(cancelled, 'rollout').status, 'skipped');
	});

	test('evaluates rollout only after verified applied remediation', () => {
		const job = makeApplied('job-applied');
		const plan = buildRemediationWorkflowOrchestration({ jobs: [job], evaluateRollout: true });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(stage(plan, 'remediation').status, 'none');
		assert.strictEqual(stage(plan, 'verification').status, 'none');
		assert.strictEqual(stage(plan, 'rollout').status, 'approval_required');
		assert.strictEqual(plan.metrics.verificationPassed, 1);
		assert.strictEqual(plan.metrics.postApplyVerificationPassed, 1);
		assert.strictEqual(plan.approval.verificationExecution, false);
		assert.strictEqual(plan.approval.pushOrDeploy, false);

		const withoutRollout = buildRemediationWorkflowOrchestration({ jobs: [job] });
		assert.strictEqual(withoutRollout.status, 'none');
		assert.strictEqual(stage(withoutRollout, 'rollout').status, 'skipped');
	});

	test('handles test-first evidence separately from ordinary CI retries', () => {
		const applied = buildRemediationWorkflowOrchestration({
			jobs: [makeApplied('job-test-first', 'ci-test-first', true)],
			evaluateRollout: true,
		});
		assert.strictEqual(applied.findings[0].testFirst, true);
		assert.strictEqual(stage(applied, 'verification').status, 'none');
		assert.strictEqual(stage(applied, 'rollout').status, 'approval_required');
		assert.strictEqual(JSON.stringify(applied).includes('src/private.test.ts'), false);

		const failed = makeJob('job-test-failed', 'verification_failed', 'ci-test-first', {
			testFirst: {
				testFile: 'src/private.test.ts',
				preFix: { ran: true, passed: false },
			},
		});
		const failedPlan = buildRemediationWorkflowOrchestration({ jobs: [failed] });
		assert.strictEqual(failedPlan.status, 'manual_review');
		assert.strictEqual(stage(failedPlan, 'triage').status, 'none');
		assert.strictEqual(stage(failedPlan, 'remediation').status, 'manual_review');
		assert.strictEqual(failedPlan.actions[0].recommendedTool, undefined);
	});

	test('does not carry stale CI retry state into a later test-first result', () => {
		const ciFailed = makeJob('job-ci-failed', 'verification_failed', 'ci-shared', {
			createdAt: '2026-01-01T00:00:01.000Z',
			updatedAt: '2026-01-01T00:00:01.000Z',
		});
		const testApplied = makeApplied('job-test-applied', 'ci-shared', true);
		testApplied.createdAt = '2026-01-01T00:00:02.000Z';
		testApplied.updatedAt = '2026-01-01T00:00:02.000Z';
		const plan = buildRemediationWorkflowOrchestration({ jobs: [ciFailed, testApplied] });
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.findings[0].recommendation, 'none');
		assert.strictEqual(plan.findings[0].failureStage, undefined);
		assert.strictEqual(plan.findings[0].recovered, true);
		assert.strictEqual(plan.actions.length, 0);
		assert.strictEqual(stage(plan, 'triage').status, 'none');
		assert.strictEqual(stage(plan, 'remediation').status, 'none');
		assert.strictEqual(stage(plan, 'verification').status, 'none');
	});

	test('keeps manual review ahead of another retry recommendation', () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry');
		const manual = makeJob('job-manual', 'post_apply_verification_failed', 'ci-manual');
		manual.postApplyVerification = { ran: true, passed: false, summary: 'private post-apply output' };
		const plan = buildRemediationWorkflowOrchestration({ jobs: [retry, manual] });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(stage(plan, 'triage').status, 'manual_review');
		assert.strictEqual(stage(plan, 'remediation').validation, 'manual_review');
		assert.strictEqual(JSON.stringify(plan).includes('private post-apply output'), false);
	});

	test('uses aggregate trend evidence without returning trend payloads', () => {
		const plan = buildRemediationWorkflowOrchestration({
			jobs: [],
			trend: {
				repo: 'repo-a',
				branch: 'main',
				currentScore: 50,
				baselineAverage: 100,
				dropPercent: 50,
			},
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.triage.trendRegression, true);
		assert.strictEqual(stage(plan, 'triage').status, 'manual_review');
		assert.strictEqual(stage(plan, 'remediation').validation, 'manual_review');
		assert.strictEqual('trend' in plan, false);
	});

	test('loads bounded finding history through the manager adapter', () => {
		const jobs = Array.from({ length: 25 }, (_, index) => makeJob(
			`job-${index}`,
			'verification_failed',
			'ci-shared',
			{
				createdAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
				updatedAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
			},
		));
		const manager = {
			listJobs: () => jobs,
			getJob: (id: string) => jobs.find(job => job.id === id)!,
		} as unknown as AgentJobManager;
		const plan = getRemediationWorkflowOrchestration(manager, { jobIds: [jobs[0].id] });
		assert.strictEqual(plan.metrics.totalJobs, 20);
		assert.strictEqual(plan.findings[0].jobIds.length, 20);
		assert.throws(() => getRemediationWorkflowOrchestration(manager, { jobIds: [jobs[0].id, jobs[0].id] }), /unique/);
	});

	test('rejects unrelated job selections', () => {
		const job = makeJob('job-general', 'applied', 'general-finding');
		const manager = {
			listJobs: () => [job],
			getJob: () => job,
		} as unknown as AgentJobManager;
		assert.throws(() => getRemediationWorkflowOrchestration(manager, { jobIds: [job.id] }), /CI remediation or test-first/);
	});
});
