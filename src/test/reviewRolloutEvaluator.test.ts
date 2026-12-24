import * as assert from 'assert';
import {
	buildReviewRolloutEvaluation,
	formatReviewRolloutEvaluationSummary,
	type ReviewRolloutEvaluationSignal,
} from '../core/reviewRolloutEvaluator';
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

function candidate(overrides: Partial<ReviewChangeSignal> = {}): ReviewChangeCandidate {
	return {
		id: 'candidate-b',
		...signal({
			profile: 'security',
			model: 'model-b',
			promptVariant: 'strict-v2',
			recall: 0.85,
			falsePositiveRate: 0.05,
			anchorAccuracy: 0.95,
			averageScore: 0.9,
		}),
		...overrides,
	};
}

function evaluation(overrides: Partial<ReviewRolloutEvaluationSignal> = {}): ReviewRolloutEvaluationSignal {
	return {
		runId: 'run-1',
		jobId: 'job-1',
		findingId: 'ci-job-1',
		status: 'completed',
		sampleSize: 5,
		totalExpected: 10,
		recall: 0.86,
		falsePositiveRate: 0.04,
		anchorAccuracy: 0.94,
		averageScore: 0.92,
		...overrides,
	};
}

function input(evaluationOverrides: Partial<ReviewRolloutEvaluationSignal> = {}, rollout?: Parameters<typeof buildReviewRolloutEvaluation>[0]['rollout']) {
	return {
		baseline: signal(),
		candidate: candidate(),
		...(rollout ? { rollout } : {}),
		evaluation: evaluation(evaluationOverrides),
	};
}

suite('Agentic Review Rollout Evaluator Test Suite', () => {
	test('recommends promotion only from sufficient aggregate canary evidence', () => {
		const plan = buildReviewRolloutEvaluation(input());
		assert.strictEqual(plan.decision, 'promote');
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.validation, 'benchmark');
		assert.strictEqual(plan.runId, 'run-1');
		assert.strictEqual(plan.jobId, 'job-1');
		assert.strictEqual(plan.candidateId, 'candidate-b');
		assert.strictEqual(plan.delta?.averageScore, 0.22);
		assert.strictEqual(plan.approval.promote, false);
		assert.strictEqual(plan.approval.rollback, false);
		assert.strictEqual(plan.approval.liveProviderRun, false);
		assert.strictEqual(plan.approval.pushOrDeploy, false);
		assert.match(formatReviewRolloutEvaluationSummary(plan), /Read-only rollout evaluation/);
	});

	test('continues observation when the score gain is below the promotion threshold', () => {
		const plan = buildReviewRolloutEvaluation(input({
			recall: 0.8,
			falsePositiveRate: 0.1,
			anchorAccuracy: 0.9,
			averageScore: 0.73,
		}));
		assert.strictEqual(plan.decision, 'continue');
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.validation, 'benchmark');
		assert.strictEqual(plan.approval.required, false);
	});

	test('routes threshold breaches to rollback review without executing rollback', () => {
		const plan = buildReviewRolloutEvaluation(input({ recall: 0.7, averageScore: 0.95 }));
		assert.strictEqual(plan.decision, 'rollback_review');
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.validation, 'manual_review');
		assert.strictEqual(plan.approval.rollback, false);
		assert.match(plan.reasons.join(' '), /recall drop/);
	});

	test('honors exact rollback boundaries with floating-point tolerance', () => {
		const plan = buildReviewRolloutEvaluation(input({
			recall: 0.75,
			falsePositiveRate: 0.15,
			anchorAccuracy: 0.85,
			averageScore: 0.65,
		}));
		assert.strictEqual(plan.decision, 'continue');
		assert.strictEqual(plan.status, 'none');
	});

	test('honors the promotion threshold and every rollback metric', () => {
		const exactPromotion = buildReviewRolloutEvaluation(input({
			recall: 0.8,
			falsePositiveRate: 0.1,
			anchorAccuracy: 0.9,
			averageScore: 0.75,
		}));
		assert.strictEqual(exactPromotion.decision, 'promote');

		const rollbackCases: Array<Partial<ReviewRolloutEvaluationSignal>> = [
			{ recall: 0.74 },
			{ falsePositiveRate: 0.16 },
			{ anchorAccuracy: 0.84 },
			{ averageScore: 0.64 },
		];
		for (const overrides of rollbackCases) {
			const plan = buildReviewRolloutEvaluation(input(overrides));
			assert.strictEqual(plan.decision, 'rollback_review');
			assert.strictEqual(plan.approval.rollback, false);
		}
	});

	test('requires the planned sample size and expected-finding minimum', () => {
		const insufficient = buildReviewRolloutEvaluation(input({ sampleSize: 4 }));
		assert.strictEqual(insufficient.decision, 'insufficient_evidence');
		assert.strictEqual(insufficient.status, 'manual_review');
		assert.match(insufficient.reasons.join(' '), /at least 5 cases/);

		const sufficient = buildReviewRolloutEvaluation(input(
			{ sampleSize: 3, totalExpected: 3 },
			{ sampleSize: 3 },
		));
		assert.strictEqual(sufficient.decision, 'promote');
	});

	test('distinguishes running, failed, and cancelled canary runs', () => {
		const running = buildReviewRolloutEvaluation(input({ status: 'running' }));
		assert.strictEqual(running.decision, 'insufficient_evidence');
		assert.match(running.reasons.join(' '), /still running/);

		for (const status of ['failed', 'cancelled'] as const) {
			const plan = buildReviewRolloutEvaluation(input({ status }));
			assert.strictEqual(plan.decision, 'manual_review');
			assert.strictEqual(plan.status, 'manual_review');
		}
	});

	test('preserves simulation evidence and manual-review gates', () => {
		const insufficient = buildReviewRolloutEvaluation({
			...input(),
			baseline: signal({ totalCases: 2, totalExpected: 2 }),
		});
		assert.strictEqual(insufficient.decision, 'insufficient_evidence');

		const regression = buildReviewRolloutEvaluation({
			...input(),
			candidate: candidate({ recall: 0.7 }),
		});
		assert.strictEqual(regression.decision, 'manual_review');
		assert.match(regression.reasons.join(' '), /simulation requires manual review/);
	});

	test('normalizes IDs and excludes raw evaluation and benchmark content', () => {
		const rawEvaluation = {
			...evaluation(),
			cases: [{ error: 'raw-evaluation-secret' }],
			error: 'raw-run-error-secret',
		} as ReviewRolloutEvaluationSignal;
		const plan = buildReviewRolloutEvaluation({
			baseline: { ...signal(), diff: 'private-baseline-diff' } as ReviewChangeSignal,
			candidate: { ...candidate(), diff: 'private-candidate-diff' } as ReviewChangeCandidate,
			evaluation: rawEvaluation,
		});
		const serialized = JSON.stringify(plan);
		assert.strictEqual(serialized.includes('raw-evaluation-secret'), false);
		assert.strictEqual(serialized.includes('raw-run-error-secret'), false);
		assert.strictEqual(serialized.includes('private-baseline-diff'), false);
		assert.strictEqual(serialized.includes('private-candidate-diff'), false);
		assert.strictEqual(plan.evaluation?.runId, 'run-1');
	});

	test('returns manual review for malformed evaluation evidence without leaking IDs', () => {
		const plan = buildReviewRolloutEvaluation(input({ runId: 'private raw run id' }));
		assert.strictEqual(plan.decision, 'manual_review');
		assert.strictEqual(plan.runId, undefined);
		assert.strictEqual(JSON.stringify(plan).includes('private raw run id'), false);
	});
});
