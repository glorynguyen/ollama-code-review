import * as assert from 'assert';
import type { AgentJob } from '../core/agentJobs';
import {
	buildAgentObservabilitySnapshot,
	computeAgentJobMetrics,
	computeEvaluationObservability,
	formatObservabilityReport,
	type EvaluationRunMetrics,
} from '../core/observability';
import { renderObservabilityDashboardHtml } from '../analytics/observabilityHtml';
import { evaluateBenchmark } from '../benchmark/metrics';

function makeJob(overrides: Partial<AgentJob> = {}): AgentJob {
	return {
		id: 'job-1',
		finding: { id: 'finding-1', message: 'SQL injection' },
		status: 'running',
		steps: [],
		createdAt: '2026-01-01T10:00:00.000Z',
		updatedAt: '2026-01-01T10:00:00.000Z',
		...overrides,
	};
}

function makeRun(overrides: Partial<EvaluationRunMetrics> = {}): EvaluationRunMetrics {
	return {
		provider: 'provider-a',
		model: 'model-a',
		totalCases: 1,
		totalExpected: 1,
		totalMatched: 1,
		totalDurationMs: 1000,
		cases: [{ totalActual: 1, anchored: 1, falsePositives: 0, score: 1, durationMs: 1000 }],
		...overrides,
	};
}

suite('Agent Observability Test Suite', () => {
	test('aggregates job lifecycle and terminal duration metrics', () => {
		const jobs = [
			makeJob({ id: 'applied', status: 'applied', updatedAt: '2026-01-01T10:02:00.000Z' }),
			makeJob({ id: 'failed', status: 'verification_failed', updatedAt: '2026-01-01T10:01:00.000Z', verification: { ran: true, passed: false, summary: 'failed' } }),
			makeJob({ id: 'waiting', status: 'approval_required', updatedAt: '2026-01-01T10:03:00.000Z', verification: { ran: true, passed: true, summary: 'passed' } }),
		];
		const metrics = computeAgentJobMetrics(jobs, new Date('2026-01-01T10:05:00.000Z'));
		assert.strictEqual(metrics.totalJobs, 3);
		assert.strictEqual(metrics.activeJobs, 1);
		assert.strictEqual(metrics.approvalRequiredJobs, 1);
		assert.strictEqual(metrics.appliedJobs, 1);
		assert.strictEqual(metrics.failedJobs, 1);
		assert.strictEqual(metrics.verificationPassedJobs, 1);
		assert.strictEqual(metrics.verificationFailedJobs, 1);
		assert.strictEqual(metrics.averageDurationMs, 90_000);
		assert.strictEqual(metrics.statusDistribution.approval_required, 1);
		assert.deepStrictEqual(metrics.recentJobs.map(job => job.id), ['waiting', 'failed', 'applied']);
	});

	test('tracks post-apply verification outcomes and failures', () => {
		const snapshot = buildAgentObservabilitySnapshot([
			makeJob({
				id: 'post-apply-pass',
				status: 'applied',
				verification: { ran: true, passed: true, summary: 'passed' },
				postApplyVerification: { ran: true, passed: true, summary: 'post-apply passed' },
			}),
			makeJob({
				id: 'post-apply-fail',
				status: 'post_apply_verification_failed',
				verification: { ran: true, passed: true, summary: 'passed' },
				postApplyVerification: { ran: true, passed: false, summary: 'post-apply failed' },
			}),
		], []);
		assert.strictEqual(snapshot.jobs.failedJobs, 1);
		assert.strictEqual(snapshot.jobs.postApplyVerificationPassedJobs, 1);
		assert.strictEqual(snapshot.jobs.postApplyVerificationFailedJobs, 1);
		assert.strictEqual(snapshot.jobs.statusDistribution.post_apply_verification_failed, 1);
		const report = formatObservabilityReport(snapshot);
		assert.match(report, /Post-apply verification: 1 passed \| 1 failed/);
		const html = renderObservabilityDashboardHtml(snapshot);
		assert.match(html, /Post-apply failed/);
	});

	test('computes verification, approval, and apply rates from job evidence', () => {
		const passedVerification = { ran: true, passed: true, summary: 'passed' };
		const jobs = [
			makeJob({
				id: 'applied',
				status: 'applied',
				approved: true,
				verification: passedVerification,
				steps: [{ stage: 'apply', status: 'completed' }],
			}),
			makeJob({
				id: 'denied',
				status: 'approval_denied',
				approved: false,
				verification: passedVerification,
				steps: [{ stage: 'approval', status: 'completed' }],
			}),
			makeJob({
				id: 'apply-error',
				status: 'error',
				approved: true,
				verification: passedVerification,
				steps: [{ stage: 'apply', status: 'failed' }],
			}),
			makeJob({
				id: 'verify-failed',
				status: 'verification_failed',
				verification: { ran: true, passed: false, summary: 'failed' },
			}),
		];
		const metrics = computeAgentJobMetrics(jobs);
		assert.strictEqual(metrics.verificationPassRate, 0.75);
		assert.strictEqual(metrics.approvalDecisionJobs, 3);
		assert.strictEqual(metrics.approvedJobs, 2);
		assert.strictEqual(metrics.approvalRate, 2 / 3);
		assert.strictEqual(metrics.applyAttemptedJobs, 2);
		assert.strictEqual(metrics.applyFailedJobs, 1);
		assert.strictEqual(metrics.applyFailureRate, 0.5);
	});

	test('aggregates evaluation metrics by model with weighted rates', () => {
		const runs = [
			makeRun({
				totalCases: 2,
				totalExpected: 2,
				totalMatched: 1,
				totalDurationMs: 1500,
				cases: [
					{ totalActual: 2, anchored: 1, falsePositives: 1, score: 0.5, durationMs: 1000 },
					{ totalActual: 0, anchored: 0, falsePositives: 0, score: 1, durationMs: 500 },
				],
			}),
			makeRun({ totalDurationMs: 500, cases: [{ totalActual: 1, anchored: 1, falsePositives: 0, score: 1, durationMs: 500 }] }),
			makeRun({ model: 'model-b', totalExpected: 1, totalMatched: 0, cases: [{ totalActual: 1, anchored: 0, falsePositives: 1, score: 0, durationMs: 250 }] }),
		];
		const metrics = computeEvaluationObservability(runs);
		assert.strictEqual(metrics.totalRuns, 3);
		assert.strictEqual(metrics.totalCases, 4);
		assert.strictEqual(metrics.recall, 0.5);
		assert.strictEqual(metrics.falsePositiveRate, 2 / 4);
		assert.strictEqual(metrics.anchorAccuracy, 2 / 4);
		assert.strictEqual(metrics.averageScore, 0.625);
		assert.strictEqual(metrics.models[0].model, 'model-a');
		assert.strictEqual(metrics.models[0].runs, 2);
		assert.strictEqual(metrics.models[1].model, 'model-b');
	});

	test('groups evaluation runs by provider and model', () => {
		const metrics = computeEvaluationObservability([
			makeRun({ provider: 'provider-b', model: 'shared-model' }),
			makeRun({ provider: 'provider-a', model: 'shared-model' }),
		]);
		assert.strictEqual(metrics.models.length, 2);
		assert.deepStrictEqual(metrics.models.map(model => ({ provider: model.provider, model: model.model })), [
			{ provider: 'provider-a', model: 'shared-model' },
			{ provider: 'provider-b', model: 'shared-model' },
		]);
	});

	test('accepts benchmark summaries directly', () => {
		const summary = evaluateBenchmark(
			[{ id: 'clean', diff: '', expected: [], clean: true }],
			{ clean: { findings: [] } },
			'model-a',
		);
		const metrics = computeEvaluationObservability([summary]);
		assert.strictEqual(metrics.totalRuns, 1);
		assert.strictEqual(metrics.recall, 1);
		assert.strictEqual(metrics.anchorAccuracy, 1);
		assert.strictEqual(metrics.models[0].model, 'model-a');
	});

	test('returns zeroed empty metrics and a readable report', () => {
		const snapshot = buildAgentObservabilitySnapshot([], [], new Date('2026-01-01T10:00:00.000Z'));
		assert.strictEqual(snapshot.jobs.totalJobs, 0);
		assert.strictEqual(snapshot.evaluation.totalRuns, 0);
		assert.strictEqual(snapshot.evaluation.recall, 0);
		const report = formatObservabilityReport(snapshot);
		assert.match(report, /Agent Observability/);
		assert.match(report, /No agent jobs yet/);
		assert.match(report, /Verification pass rate/);
		assert.match(report, /Approval rate/);
		assert.match(report, /Apply failure rate/);
	});

	test('renders an escaped HTML dashboard', () => {
		const snapshot = buildAgentObservabilitySnapshot([
			makeJob({ id: '<script>alert(1)</script>', status: 'applied' }),
		], [makeRun({ model: 'model-<unsafe>' })]);
		const html = renderObservabilityDashboardHtml(snapshot);
		assert.match(html, /Agent Observability/);
		assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
		assert.match(html, /model-&lt;unsafe&gt;/);
		assert.doesNotMatch(html, /<script>alert/);
		assert.match(html, /100\.0%/);
		assert.match(html, /Verification pass rate/);
		assert.match(html, /Provider/);
	});
});
