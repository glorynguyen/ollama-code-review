import * as assert from 'assert';
import type { BenchmarkSummary } from '../benchmark/metrics';
import {
	buildReviewChangeSimulation,
	formatReviewChangeSimulationSummary,
	toReviewChangeSignal,
	type ReviewChangeCandidate,
	type ReviewChangeSignal,
} from '../core/reviewChangeSimulator';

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

function fullBenchmark(): BenchmarkSummary {
	return {
		model: 'model-a',
		totalCases: 4,
		totalExpected: 10,
		totalMatched: 4,
		recall: 0.4,
		falsePositiveRate: 0.5,
		anchorAccuracy: 0.6,
		averageScore: 0.4,
		totalDurationMs: 10,
		cases: [{ caseId: 'case', expected: 1, matched: 0, falsePositives: 1, anchored: 0, totalActual: 1, score: 0, durationMs: 1, error: 'raw benchmark error' }],
	};
}

suite('Agentic Review Change Simulator Test Suite', () => {
	test('recommends a candidate only when aggregate quality improves without material regression', () => {
		const plan = buildReviewChangeSimulation({
			baseline: signal(),
			candidates: [candidate('candidate-b', {
				profile: 'security',
				model: 'model-b',
				promptVariant: 'strict-v2',
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
			})],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.validation, 'benchmark');
		assert.strictEqual(plan.recommendedCandidateId, 'candidate-b');
		assert.strictEqual(plan.simulations[0].decision, 'promote');
		assert.strictEqual(plan.simulations[0].delta.averageScore, 0.2);
		assert.deepStrictEqual(plan.simulations[0].target, {
			profile: 'security',
			model: 'model-b',
			promptVariant: 'strict-v2',
		});
		assert.match(formatReviewChangeSimulationSummary(plan), /Read-only simulation/);
	});

	test('keeps the baseline when the score gain is below the promotion threshold', () => {
		const plan = buildReviewChangeSimulation({
			baseline: signal(),
			candidates: [candidate('small-gain', { averageScore: 0.72 })],
		});
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.recommendedCandidateId, undefined);
		assert.strictEqual(plan.simulations[0].decision, 'keep_baseline');
	});

	test('routes material quality regressions to manual review', () => {
		const plan = buildReviewChangeSimulation({
			baseline: signal(),
			candidates: [candidate('recall-regression', { recall: 0.7, averageScore: 0.95 })],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.validation, 'manual_review');
		assert.strictEqual(plan.recommendedCandidateId, undefined);
		assert.strictEqual(plan.simulations[0].decision, 'manual_review');
		assert.match(plan.simulations[0].reasons.join(' '), /Recall decreases/);
	});

	test('does not promote candidates with insufficient benchmark evidence', () => {
		const plan = buildReviewChangeSimulation({
			baseline: signal({ totalCases: 2, totalExpected: 2 }),
			candidates: [candidate('candidate-b', { averageScore: 0.9 })],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.recommendedCandidateId, undefined);
		assert.strictEqual(plan.simulations[0].decision, 'insufficient_evidence');
		assert.strictEqual(plan.simulations[0].validation, 'manual_review');
	});

	test('honors exact promotion and regression tolerances across floating-point boundaries', () => {
		const plan = buildReviewChangeSimulation({
			baseline: signal({ averageScore: 0.25 }),
			candidates: [candidate('boundary', {
				averageScore: 0.3,
				falsePositiveRate: 0.15,
				anchorAccuracy: 0.85,
			})],
		});
		assert.strictEqual(plan.simulations[0].decision, 'promote');
		assert.strictEqual(plan.recommendedCandidateId, 'boundary');
	});

	test('bounds simulations and adapts benchmark summaries without raw cases', () => {
		const adapted = toReviewChangeSignal(fullBenchmark(), { profile: 'security', promptVariant: 'v2' });
		assert.strictEqual('cases' in adapted, false);
		const candidates = Array.from({ length: 12 }, (_, index) => candidate(`candidate-${index}`, { averageScore: 0.9 }));
		const plan = buildReviewChangeSimulation({ baseline: adapted, candidates });
		assert.strictEqual(plan.simulations.length, 5);
		assert.strictEqual(plan.omittedCandidates, 7);
		const serialized = JSON.stringify(plan);
		assert.strictEqual(serialized.includes('raw benchmark error'), false);
	});
});
