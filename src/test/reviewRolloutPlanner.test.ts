import * as assert from 'assert';
import {
	buildReviewRolloutPlan,
	formatReviewRolloutSummary,
} from '../core/reviewRolloutPlanner';
import type { ReviewChangeCandidate, ReviewChangeSignal } from '../core/reviewChangeSimulator';

function signal(overrides: Partial<ReviewChangeSignal> = {}): ReviewChangeSignal {
	return {
		profile: 'general',
		model: 'model-a',
		promptVariant: 'v1',
		totalCases: 4,
		totalExpected: 10,
		recall: 0.8,
		falsePositiveRate: 0.1,
		anchorAccuracy: 0.9,
		averageScore: 0.7,
		...overrides,
	};
}

function candidate(id: string, overrides: Partial<ReviewChangeSignal> = {}): ReviewChangeCandidate {
	return { id, ...signal(overrides) };
}

const strongCandidate = candidate('candidate-b', {
	profile: 'security',
	model: 'model-b',
	promptVariant: 'strict-v2',
	recall: 0.85,
	falsePositiveRate: 0.05,
	anchorAccuracy: 0.95,
	averageScore: 0.9,
});

suite('Agentic Review Rollout Planner Test Suite', () => {
	test('builds an approval-gated dry-run canary plan for the recommended candidate', () => {
		const plan = buildReviewRolloutPlan({
			baseline: signal(),
			candidates: [strongCandidate],
			rollout: {
				sampleSize: 6,
				canaryPercent: 20,
				schedule: { intervalMinutes: 30, maxRuns: 4 },
				rollback: { recallDrop: 0.1, falsePositiveIncrease: 0.08, averageScoreDrop: 0.04, anchorAccuracyDrop: 0.06 },
			},
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.validation, 'benchmark');
		assert.strictEqual(plan.candidateId, 'candidate-b');
		assert.strictEqual(plan.canary.sampleSize, 6);
		assert.strictEqual(plan.canary.canaryPercent, 20);
		assert.deepStrictEqual(plan.canary.schedule, { intervalMinutes: 30, maxRuns: 4, mode: 'dry_run' });
		assert.deepStrictEqual(plan.rollback, { recallDrop: 0.1, falsePositiveIncrease: 0.08, averageScoreDrop: 0.04, anchorAccuracyDrop: 0.06 });
		assert.strictEqual(plan.approval.liveProviderRun, false);
		assert.strictEqual(plan.approval.configurationChange, false);
		assert.strictEqual(plan.approval.pushOrDeploy, false);
		assert.match(formatReviewRolloutSummary(plan), /Read-only rollout plan/);
	});

	test('uses safe defaults when rollout options are omitted', () => {
		const plan = buildReviewRolloutPlan({ baseline: signal(), candidates: [strongCandidate] });
		assert.strictEqual(plan.canary.sampleSize, 5);
		assert.strictEqual(plan.canary.canaryPercent, 10);
		assert.deepStrictEqual(plan.canary.schedule, { intervalMinutes: 60, maxRuns: 3, mode: 'dry_run' });
		assert.deepStrictEqual(plan.rollback, { recallDrop: 0.05, falsePositiveIncrease: 0.05, averageScoreDrop: 0.05, anchorAccuracyDrop: 0.05 });
	});

	test('does not create a rollout for a candidate that keeps the baseline', () => {
		const plan = buildReviewRolloutPlan({
			baseline: signal(),
			candidates: [candidate('small-gain', { averageScore: 0.72 })],
			candidateId: 'small-gain',
		});
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.validation, 'none');
		assert.strictEqual(plan.simulation?.decision, 'keep_baseline');
		assert.strictEqual(plan.approval.required, false);
	});

	test('routes regressions and insufficient evidence to manual review', () => {
		const regression = buildReviewRolloutPlan({
			baseline: signal(),
			candidates: [candidate('recall-regression', { recall: 0.7, averageScore: 0.95 })],
		});
		assert.strictEqual(regression.status, 'manual_review');
		assert.strictEqual(regression.validation, 'manual_review');
		assert.strictEqual(regression.dryRun, true);
		const insufficient = buildReviewRolloutPlan({
			baseline: signal({ totalCases: 2, totalExpected: 2 }),
			candidates: [strongCandidate],
		});
		assert.strictEqual(insufficient.status, 'manual_review');
		assert.strictEqual(insufficient.simulation?.decision, 'insufficient_evidence');
	});

	test('returns no rollout when there is no promotable candidate', () => {
		const plan = buildReviewRolloutPlan({ baseline: signal(), candidates: [] });
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.approval.required, false);
		assert.strictEqual(plan.simulation, undefined);
		assert.match(plan.reasons.join(' '), /No promotable candidate/);
	});

	test('flags an unknown requested candidate for manual review', () => {
		const plan = buildReviewRolloutPlan({ baseline: signal(), candidates: [strongCandidate], candidateId: 'missing' });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.simulation, undefined);
		assert.match(plan.reasons.join(' '), /requested candidate/);
	});
});
