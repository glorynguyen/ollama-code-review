import * as assert from 'assert';
import type { ReviewBenchmarkSignal, ReviewCiFeedbackSignal } from '../core/reviewFeedbackOptimizer';
import type { ReviewChangeCandidate, ReviewChangeSignal } from '../core/reviewChangeSimulator';
import { buildReviewLoopOrchestration, formatReviewLoopOrchestrationSummary } from '../core/reviewLoopOrchestrator';

const baseline: ReviewChangeSignal = {
	profile: 'general',
	model: 'model-a',
	promptVariant: 'v1',
	totalCases: 4,
	totalExpected: 10,
	recall: 0.8,
	falsePositiveRate: 0.1,
	anchorAccuracy: 0.9,
	averageScore: 0.7,
};

const strongCandidate: ReviewChangeCandidate = {
	...baseline,
	id: 'candidate-b',
	profile: 'security',
	model: 'model-b',
	promptVariant: 'strict-v2',
	recall: 0.85,
	falsePositiveRate: 0.05,
	anchorAccuracy: 0.95,
	averageScore: 0.9,
};

const goodBenchmark: ReviewBenchmarkSignal = {
	model: 'model-a',
	totalCases: 4,
	totalExpected: 10,
	recall: 0.8,
	falsePositiveRate: 0.1,
	anchorAccuracy: 0.9,
	averageScore: 0.8,
};

const noCiFeedback: ReviewCiFeedbackSignal = {
	failedFindings: 0,
	manualReview: 0,
	retryRecommended: 0,
	recoveredFindings: 0,
	recoveryRate: 0,
};

suite('Agentic Review Loop Orchestrator Test Suite', () => {
	test('orchestrates feedback, simulation, rollout, and knowledge stages', () => {
		const plan = buildReviewLoopOrchestration({
			lifecycle: { totalFindings: 10, dismissedFalsePositives: 1, recurring: 1, resolved: 1 },
			benchmarks: [goodBenchmark],
			ciFeedback: noCiFeedback,
			baseline,
			candidates: [strongCandidate],
			patterns: [{ id: 'sql-migration', fileGlob: '**/*.sql', total: 10, recurring: 4, resolved: 1 }],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.validation, 'benchmark');
		assert.strictEqual(plan.dryRun, true);
		assert.deepStrictEqual(plan.stages.map(stage => stage.id), ['feedback', 'simulation', 'rollout', 'knowledge']);
		assert.strictEqual(plan.stages[0].status, 'none');
		assert.strictEqual(plan.stages[1].status, 'approval_required');
		assert.strictEqual(plan.stages[2].status, 'approval_required');
		assert.strictEqual(plan.stages[3].status, 'approval_required');
		assert.deepStrictEqual(plan.stages[1].dependsOn, ['feedback']);
		assert.deepStrictEqual(plan.stages[2].dependsOn, ['simulation']);
		assert.deepStrictEqual(plan.stages[3].dependsOn, ['feedback']);
		assert.strictEqual(plan.approval.providerCalls, false);
		assert.strictEqual(plan.approval.jobCreation, false);
		assert.strictEqual(plan.approval.fileChanges, false);
		assert.match(formatReviewLoopOrchestrationSummary(plan), /Read-only orchestration plan/);
	});

	test('blocks downstream stages when feedback requires manual review', () => {
		const plan = buildReviewLoopOrchestration({
			benchmarks: [goodBenchmark],
			ciFeedback: { ...noCiFeedback, failedFindings: 3, manualReview: 2, recoveryRate: 0.2 },
			baseline,
			candidates: [strongCandidate],
			patterns: [{ id: 'sql-migration', total: 10, recurring: 4 }],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.validation, 'manual_review');
		assert.strictEqual(plan.stages[0].status, 'manual_review');
		for (const stage of plan.stages.slice(1)) {
			assert.strictEqual(stage.status, 'skipped');
			assert.strictEqual(stage.plan, undefined);
			assert.match(stage.reason ?? '', /manual review/);
		}
	});

	test('skips simulation and rollout when baseline is missing', () => {
		const plan = buildReviewLoopOrchestration({ benchmarks: [goodBenchmark], ciFeedback: noCiFeedback });
		assert.strictEqual(plan.status, 'none');
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.stages[1].status, 'skipped');
		assert.strictEqual(plan.stages[2].status, 'skipped');
		assert.match(plan.stages[1].reason ?? '', /Baseline is required/);
		assert.strictEqual(plan.stages[3].status, 'none');
	});

	test('blocks rollout when simulation needs manual review', () => {
		const plan = buildReviewLoopOrchestration({
			benchmarks: [goodBenchmark],
			ciFeedback: noCiFeedback,
			baseline: { ...baseline, totalCases: 2, totalExpected: 2 },
			candidates: [strongCandidate],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.stages[1].status, 'manual_review');
		assert.strictEqual(plan.stages[1].plan?.status, 'manual_review');
		assert.strictEqual(plan.stages[2].status, 'skipped');
		assert.match(plan.stages[2].reason ?? '', /manual review/);
	});

	test('preserves combined validation without blocking approval-only downstream planning', () => {
		const plan = buildReviewLoopOrchestration({
			benchmarks: [{ ...goodBenchmark, recall: 0.4, anchorAccuracy: 0.6 }],
			ciFeedback: { ...noCiFeedback, failedFindings: 3, manualReview: 2, recoveryRate: 0.2 },
			baseline,
			candidates: [strongCandidate],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
		assert.strictEqual(plan.stages[1].status, 'approval_required');
		assert.strictEqual(plan.stages[2].status, 'approval_required');
	});
});
