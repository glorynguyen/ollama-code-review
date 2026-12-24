import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopVerificationResult } from '../core/agentLoop';
import {
	buildRegressionTriagePlan,
	formatRegressionTriageSummary,
	type RegressionTriageTrend,
} from '../core/regressionTriage';
import { getRegressionTriagePlan } from '../agent/regressionTriage';

function makeJob(id: string, status: AgentJobStatus, findingId = `ci-${id}`): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'CI failure', file: 'src/db.ts', line: 2 },
		status,
		verification: status === 'verification_failed'
			? { ran: true, passed: false, summary: 'raw-verification-secret' }
			: undefined,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}

function makeTrend(overrides: Partial<RegressionTriageTrend> = {}): RegressionTriageTrend {
	return {
		repo: 'repo-a',
		branch: 'main',
		currentScore: 50,
		baselineAverage: 100,
		dropPercent: 50,
		thresholdPercent: 20,
		windowDays: 7,
		sampleSize: 2,
		...overrides,
	};
}

suite('Agentic Regression Triage Test Suite', () => {
	test('combines trend and CI evidence without exposing generated or raw output', () => {
		const job = makeJob('job-1', 'verification_failed');
		job.fix = { code: 'generated-secret' };
		const plan = buildRegressionTriagePlan([job], makeTrend());
		assert.strictEqual(plan.status, 'retry_with_approval');
		assert.strictEqual(plan.priority, 'high');
		assert.strictEqual(plan.trendRegression, true);
		assert.strictEqual(plan.actions[0].recommendedTool, 'retry_agent_job');
		assert.strictEqual(plan.hypotheses.length, 2);
		assert.strictEqual(JSON.stringify(plan).includes('generated-secret'), false);
		assert.strictEqual(JSON.stringify(plan).includes('raw-verification-secret'), false);
		const summary = formatRegressionTriageSummary(plan);
		assert.match(summary, /## Agentic Regression Triage/);
		assert.match(summary, /retry_agent_job/);
		assert.match(summary, /Read-only plan/);
	});

	test('uses a strict trend threshold and requires manual review for trend-only evidence', () => {
		const atThreshold = buildRegressionTriagePlan([], makeTrend({ currentScore: 80, dropPercent: 20 }));
		assert.strictEqual(atThreshold.trendRegression, false);
		assert.strictEqual(atThreshold.status, 'none');
		const trendOnly = buildRegressionTriagePlan([], makeTrend({ dropPercent: 20.1 }));
		assert.strictEqual(trendOnly.trendRegression, true);
		assert.strictEqual(trendOnly.status, 'manual_review');
		assert.strictEqual(trendOnly.actions.length, 0);
		assert.strictEqual(trendOnly.hypotheses[0].source, 'review_trend');
	});

	test('keeps post-apply failures in manual review', () => {
		const job = makeJob('job-post', 'post_apply_verification_failed');
		job.postApplyVerification = { ran: true, passed: false, summary: 'post-apply-secret' };
		const plan = buildRegressionTriagePlan([job]);
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendation, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendedTool, undefined);
		assert.strictEqual(JSON.stringify(plan).includes('post-apply-secret'), false);
	});

	test('loads bounded finding history and distinguishes recovered failures', () => {
		const failed = makeJob('job-1', 'verification_failed', 'ci-shared');
		failed.createdAt = '2026-01-01T00:00:01.000Z';
		const applied = makeJob('job-2', 'applied', 'ci-shared');
		applied.createdAt = '2026-01-01T00:00:02.000Z';
		applied.retryOf = failed.id;
		applied.attempt = 2;
		const unrelated = makeJob('job-3', 'verification_failed', 'ci-other');
		const jobs = [failed, applied, unrelated];
		const manager = {
			listJobs: () => jobs,
			getJob: (id: string) => {
				const job = jobs.find(candidate => candidate.id === id);
				if (!job) { throw new Error(`Missing ${id}`); }
				return job;
			},
		} as AgentJobManager;
		const plan = getRegressionTriagePlan(manager, { jobIds: [applied.id] });
		assert.strictEqual(plan.feedback.totalFindings, 1);
		assert.strictEqual(plan.feedback.recoveredFindings, 1);
		assert.strictEqual(plan.status, 'monitor');
		assert.throws(() => getRegressionTriagePlan(manager, { jobIds: [applied.id, applied.id] }), /unique/);
	});

	test('caps selected finding history at the triage bound', () => {
		const jobs = Array.from({ length: 25 }, (_, index) => {
			const job = makeJob(`job-${index}`, 'verification_failed', 'ci-shared');
			job.createdAt = `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`;
			return job;
		});
		const manager = {
			listJobs: () => jobs,
			getJob: (id: string) => jobs.find(job => job.id === id)!,
		} as unknown as AgentJobManager;
		const plan = getRegressionTriagePlan(manager, { jobIds: [jobs[0].id] });
		assert.strictEqual(plan.feedback.findings[0].jobIds.length, 20);
	});

	test('routes approval denials to manual review', () => {
		const plan = buildRegressionTriagePlan([makeJob('job-denied', 'approval_denied')]);
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.actions[0].recommendation, 'manual_review');
		assert.strictEqual(plan.actions[0].failureStage, 'approval');
	});

	test('rejects non-CI job selection', () => {
		const job = makeJob('job-general', 'applied', 'general-finding');
		const manager = {
			listJobs: () => [job],
			getJob: () => job,
		} as unknown as AgentJobManager;
		assert.throws(() => getRegressionTriagePlan(manager, { jobIds: [job.id] }), /CI remediation jobs/);
	});
});
