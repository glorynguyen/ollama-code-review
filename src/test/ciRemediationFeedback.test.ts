import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopStep, AgentLoopVerificationResult } from '../core/agentLoop';
import { getCiRemediationStatus } from '../agent/ciRemediation';
import {
	buildCiRemediationFeedback,
	CI_REMEDIATION_FEEDBACK_MAX_ATTEMPTS,
} from '../core/ciRemediationFeedback';
import { buildCiRemediationStatus, formatCiRemediationSummary } from '../core/ciRemediationStatus';

interface JobOptions {
	findingId?: string;
	createdAt?: string;
	updatedAt?: string;
	verification?: AgentLoopVerificationResult;
	postApplyVerification?: AgentLoopVerificationResult;
	steps?: AgentLoopStep[];
	error?: string;
}

function makeJob(id: string, status: AgentJobStatus, options: JobOptions = {}): AgentJob {
	return {
		id,
		finding: {
			id: options.findingId ?? `ci-finding-${id}`,
			message: 'CI failure',
			file: 'src/db.ts',
			line: 2,
		},
		status,
		verification: options.verification,
		postApplyVerification: options.postApplyVerification,
		steps: options.steps ?? [],
		error: options.error,
		createdAt: options.createdAt ?? '2026-01-01T00:00:00.000Z',
		updatedAt: options.updatedAt ?? options.createdAt ?? '2026-01-01T00:00:00.000Z',
	};
}

function failedVerification(summary = 'failed'): AgentLoopVerificationResult {
	return { ran: true, passed: false, summary };
}

suite('CI Remediation Feedback Test Suite', () => {
	test('classifies pre-apply failures and bounds retry recommendations', () => {
		const first = makeJob('job-1', 'verification_failed', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:01.000Z',
			verification: failedVerification(),
		});
		const second = makeJob('job-2', 'verification_failed', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:02.000Z',
			verification: failedVerification(),
		});
		const firstFeedback = buildCiRemediationFeedback([first]);
		assert.strictEqual(firstFeedback.findings[0].failureStage, 'pre_apply_verification');
		assert.strictEqual(firstFeedback.findings[0].recommendation, 'retry_with_approval');
		assert.strictEqual(firstFeedback.retryRecommended, 1);

		const secondFeedback = buildCiRemediationFeedback([second, first]);
		assert.deepStrictEqual(secondFeedback.findings[0].jobIds, ['job-1', 'job-2']);
		assert.strictEqual(secondFeedback.findings[0].attempts, CI_REMEDIATION_FEEDBACK_MAX_ATTEMPTS);
		assert.strictEqual(secondFeedback.findings[0].recommendation, 'manual_review');
		assert.strictEqual(secondFeedback.manualReview, 1);
	});

	test('requires manual review for post-apply and runtime failures', () => {
		const postApplyFailure = makeJob('job-1', 'post_apply_verification_failed', {
			findingId: 'ci-post-apply',
			postApplyVerification: failedVerification('post-apply failed'),
			steps: [{ stage: 'post_apply_verify', status: 'failed' }],
		});
		const applyError = makeJob('job-2', 'error', {
			findingId: 'ci-apply',
			steps: [{ stage: 'apply', status: 'failed' }],
			error: 'apply failed',
		});
		const feedback = buildCiRemediationFeedback([postApplyFailure, applyError]);
		assert.strictEqual(feedback.findings[0].failureStage, 'apply');
		assert.strictEqual(feedback.findings[0].recommendation, 'manual_review');
		assert.strictEqual(feedback.findings[1].failureStage, 'post_apply_verification');
		assert.strictEqual(feedback.findings[1].recommendation, 'manual_review');
		assert.strictEqual(feedback.retryRecommended, 0);
	});

	test('measures recovery when a later job applies the same finding', () => {
		const failed = makeJob('job-1', 'verification_failed', {
			findingId: 'ci-recovered',
			createdAt: '2026-01-01T00:00:01.000Z',
		});
		const applied = makeJob('job-2', 'applied', {
			findingId: 'ci-recovered',
			createdAt: '2026-01-01T00:00:02.000Z',
		});
		applied.retryOf = 'job-1';
		applied.attempt = 2;
		const stillFailed = makeJob('job-3', 'verification_failed', {
			findingId: 'ci-unrecovered',
			createdAt: '2026-01-01T00:00:01.000Z',
		});
		const feedback = buildCiRemediationFeedback([applied, stillFailed, failed]);
		assert.strictEqual(feedback.failedFindings, 2);
		assert.strictEqual(feedback.recoveredFindings, 1);
		assert.strictEqual(feedback.recoveryRate, 0.5);
		const recovered = feedback.findings.find(item => item.findingId === 'ci-recovered');
		assert.strictEqual(recovered?.recovered, true);
		assert.strictEqual(recovered?.retryOf, 'job-1');
		assert.strictEqual(recovered?.attempt, 2);
	});

	test('does not include generated fix content in feedback', () => {
		const job = makeJob('job-1', 'verification_failed');
		job.fix = { code: 'generated-secret' };
		const feedback = buildCiRemediationFeedback([job]);
		assert.strictEqual(JSON.stringify(feedback).includes('generated-secret'), false);
	});

	test('loads only history for selected findings through the manager', () => {
		const previous = makeJob('job-1', 'verification_failed', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:01.000Z',
		});
		const latest = makeJob('job-2', 'applied', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:02.000Z',
		});
		const unrelated = makeJob('job-3', 'verification_failed', { findingId: 'ci-other' });
		const jobs = [previous, latest, unrelated];
		const manager = {
			getJob: (id: string): AgentJob => {
				const job = jobs.find(candidate => candidate.id === id);
				if (!job) {
					throw new Error(`Missing ${id}`);
				}
				return job;
			},
			listJobs: (): AgentJob[] => jobs,
		} as AgentJobManager;
		const status = getCiRemediationStatus(manager, ['job-2']);
		assert.strictEqual(status.feedback.totalFindings, 1);
		assert.strictEqual(status.feedback.findings[0].attempts, 2);
		assert.strictEqual(status.feedback.recoveredFindings, 1);
		assert.match(formatCiRemediationSummary(status), /\*\*Recovery:\*\* 1\/1/);
	});

	test('renders retry linkage in the Markdown summary', () => {
		const original = makeJob('job-1', 'verification_failed', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:01.000Z',
		});
		const retry = makeJob('job-2', 'verification_failed', {
			findingId: 'ci-shared',
			createdAt: '2026-01-01T00:00:02.000Z',
		});
		retry.retryOf = original.id;
		retry.attempt = 2;
		const summary = formatCiRemediationSummary(buildCiRemediationStatus([retry], [original, retry]));
		assert.match(summary, /Retry of/);
		assert.match(summary, /job-1/);
		assert.match(summary, /manual_review/);
	});

	test('renders retry guidance in the Markdown summary', () => {
		const job = makeJob('job-1', 'verification_failed', { verification: failedVerification() });
		const status = buildCiRemediationStatus([job]);
		const summary = formatCiRemediationSummary(status);
		assert.match(summary, /\*\*Feedback:\*\* 1 findings \| 1 retry with approval \| 0 manual review/);
		assert.match(summary, /### Feedback learning/);
		assert.match(summary, /retry_with_approval/);
		assert.match(summary, /pre_apply_verification/);
	});
});
