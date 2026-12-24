import * as assert from 'assert';
import type { BenchmarkSummary } from '../benchmark/metrics';
import type { FindingLifecycleResult } from '../reviewFindings/lifecycle';
import type { CiRemediationFeedback } from '../core/ciRemediationFeedback';
import {
	buildReviewFeedbackOptimization,
	formatReviewFeedbackOptimizationSummary,
	toLifecycleFeedbackSignal,
	toReviewBenchmarkSignal,
	toReviewCiFeedbackSignal,
	type ReviewBenchmarkSignal,
} from '../core/reviewFeedbackOptimizer';

function benchmark(overrides: Partial<ReviewBenchmarkSignal> = {}): ReviewBenchmarkSignal {
	return {
		model: 'model-a',
		totalCases: 4,
		totalExpected: 10,
		recall: 0.8,
		falsePositiveRate: 0.1,
		anchorAccuracy: 0.9,
		averageScore: 0.8,
		...overrides,
	};
}

function fullBenchmark(overrides: Partial<BenchmarkSummary> = {}): BenchmarkSummary {
	return {
		model: 'model-a',
		totalCases: 1,
		totalExpected: 1,
		totalMatched: 1,
		recall: 1,
		falsePositiveRate: 0,
		anchorAccuracy: 1,
		averageScore: 1,
		totalDurationMs: 10,
		cases: [],
		...overrides,
	};
}

function lifecycleResult(): FindingLifecycleResult {
	return {
		state: {
			version: 1,
			records: {
				one: {
					fingerprint: 'one',
					severity: 'high',
					message: 'private review text',
					status: 'suppressed',
					firstSeen: '2026-01-01T00:00:00.000Z',
					lastSeen: '2026-01-01T00:00:00.000Z',
					dismissReason: 'false-positive',
				},
			},
		},
		infos: new Map(),
		visibleFindings: [],
		suppressedFindings: [],
		newCount: 0,
		recurringCount: 2,
		resolvedCount: 1,
		suppressedCount: 1,
		resolved: [],
	};
}

function ciFeedback(overrides: Partial<CiRemediationFeedback> = {}): CiRemediationFeedback {
	return {
		findings: [],
		totalFindings: 0,
		retryRecommended: 0,
		manualReview: 0,
		failedFindings: 0,
		recoveredFindings: 0,
		recoveryRate: 0,
		...overrides,
	};
}

suite('Agentic Review Feedback Optimizer Test Suite', () => {
	test('prioritizes aggregate noise, recall, anchor, recurrence, and CI evidence', () => {
		const plan = buildReviewFeedbackOptimization({
			lifecycle: { totalFindings: 20, dismissedFalsePositives: 6, acceptedRisk: 1, recurring: 4, resolved: 1 },
			benchmarks: [benchmark({ recall: 0.4, falsePositiveRate: 0.5, anchorAccuracy: 0.6, averageScore: 0.4 })],
			ciFeedback: { failedFindings: 3, manualReview: 2, retryRecommended: 0, recoveredFindings: 0, recoveryRate: 0.2 },
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
		const ids = plan.recommendations.map(item => item.id);
		assert.ok(ids.includes('reduce-false-positives'));
		assert.ok(ids.includes('improve-recall-model-a'));
		assert.ok(ids.includes('improve-anchors-model-a'));
		assert.ok(ids.includes('address-recurring-findings'));
		assert.ok(ids.includes('review-remediation-failures'));
		assert.strictEqual(plan.recommendations.length, 5);
		const summary = formatReviewFeedbackOptimizationSummary(plan);
		assert.match(summary, /Read-only plan/);
		assert.match(summary, /Reduce review noise/);
	});

	test('stays read-only when evidence is below minimum sample thresholds', () => {
		const plan = buildReviewFeedbackOptimization({
			lifecycle: { totalFindings: 10, dismissedFalsePositives: 2, recurring: 2, resolved: 2 },
			benchmarks: [benchmark({ totalCases: 2, recall: 0.1, falsePositiveRate: 0.9, anchorAccuracy: 0.1 })],
			ciFeedback: { failedFindings: 1, manualReview: 1, recoveryRate: 0 },
		});
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.validation, 'none');
		assert.deepStrictEqual(plan.recommendations, []);
	});

	test('recommends a model only for a meaningful validated advantage', () => {
		const plan = buildReviewFeedbackOptimization({
			currentModel: 'model-a',
			benchmarks: [
				benchmark({ model: 'model-a', recall: 0.8, averageScore: 0.7 }),
				benchmark({ model: 'model-b', recall: 0.85, averageScore: 0.85 }),
			],
		});
		const recommendation = plan.recommendations.find(item => item.kind === 'select_model');
		assert.ok(recommendation);
		assert.deepStrictEqual(recommendation.target, { model: 'model-b' });
		assert.strictEqual(recommendation.validation, 'benchmark');
		assert.strictEqual(plan.status, 'approval_required');
		const insufficient = buildReviewFeedbackOptimization({
			currentModel: 'model-a',
			benchmarks: [
				benchmark({ model: 'model-a', recall: 0.8, averageScore: 0.7 }),
				benchmark({ model: 'model-b', recall: 0.85, averageScore: 0.75 }),
			],
		});
		assert.strictEqual(insufficient.recommendations.some(item => item.kind === 'select_model'), false);
	});

	test('adapts existing stores without retaining raw review or benchmark content', () => {
		const lifecycle = toLifecycleFeedbackSignal(lifecycleResult());
		assert.strictEqual(lifecycle.dismissedFalsePositives, 1);
		assert.strictEqual(lifecycle.recurring, 2);
		const full = fullBenchmark({
			totalCases: 4,
			totalExpected: 10,
			recall: 0.4,
			falsePositiveRate: 0.5,
			anchorAccuracy: 0.6,
			averageScore: 0.4,
			cases: [{ caseId: 'case', expected: 1, matched: 0, falsePositives: 1, anchored: 0, totalActual: 1, score: 0, durationMs: 1, error: 'raw benchmark error' }],
		});
		const signal = toReviewBenchmarkSignal(full);
		assert.strictEqual('cases' in signal, false);
		const ci = toReviewCiFeedbackSignal(ciFeedback({ failedFindings: 3, manualReview: 2, recoveryRate: 0.2 }));
		const plan = buildReviewFeedbackOptimization({ lifecycle, benchmarks: [signal], ciFeedback: ci });
		const serialized = JSON.stringify(plan);
		assert.strictEqual(serialized.includes('private review text'), false);
		assert.strictEqual(serialized.includes('raw benchmark error'), false);
	});
});
