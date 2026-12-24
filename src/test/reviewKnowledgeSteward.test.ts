import * as assert from 'assert';
import type { ReviewBenchmarkSignal, ReviewCiFeedbackSignal } from '../core/reviewFeedbackOptimizer';
import {
	buildReviewKnowledgeSteward,
	formatReviewKnowledgeStewardSummary,
	type ReviewKnowledgePatternSignal,
} from '../core/reviewKnowledgeSteward';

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

function ciFeedback(overrides: Partial<ReviewCiFeedbackSignal> = {}): ReviewCiFeedbackSignal {
	return {
		failedFindings: 0,
		manualReview: 0,
		retryRecommended: 0,
		recoveredFindings: 0,
		recoveryRate: 0,
		...overrides,
	};
}

function pattern(overrides: Partial<ReviewKnowledgePatternSignal> = {}): ReviewKnowledgePatternSignal {
	return {
		id: 'pattern-a',
		total: 10,
		recurring: 0,
		resolved: 0,
		falsePositives: 0,
		...overrides,
	};
}

suite('Agentic Knowledge Steward Test Suite', () => {
	test('creates knowledge and rule recommendations with benchmark and CI gates', () => {
		const plan = buildReviewKnowledgeSteward({
			benchmarks: [benchmark({ recall: 0.4, anchorAccuracy: 0.6, averageScore: 0.4 })],
			ciFeedback: ciFeedback({ failedFindings: 3, manualReview: 2, recoveryRate: 0.2 }),
			patterns: [
				pattern({ id: 'sql-migration', fileGlob: '**/*.sql', category: 'security', recurring: 4, resolved: 1 }),
				pattern({ id: 'existing-pattern', total: 5, recurring: 3 }),
			],
			existingKnowledgeIds: ['existing-pattern'],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
		const ids = plan.recommendations.map(item => item.id);
		assert.ok(ids.includes('benchmark-guidance-model-a'));
		assert.ok(ids.includes('recurring-sql-migration'));
		assert.ok(ids.includes('review-remediation-before-knowledge'));
		assert.strictEqual(ids.includes('recurring-existing-pattern'), false);
		const rule = plan.recommendations.find(item => item.id === 'recurring-sql-migration');
		assert.strictEqual(rule?.kind, 'rule');
		assert.deepStrictEqual(rule?.target, { patternId: 'sql-migration', fileGlob: '**/*.sql', category: 'security' });
		assert.strictEqual(plan.approval.knowledgeBaseChange, false);
		assert.strictEqual(plan.approval.rulesChange, false);
		assert.match(formatReviewKnowledgeStewardSummary(plan), /Read-only knowledge plan/);
	});

	test('requires manual review for false-positive knowledge recommendations', () => {
		const plan = buildReviewKnowledgeSteward({
			patterns: [pattern({ id: 'noisy-sql', fileGlob: '**/*.sql', total: 10, falsePositives: 4 })],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.validation, 'manual_review');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.recommendations[0].kind, 'knowledge');
		assert.strictEqual(plan.recommendations[0].validation, 'manual_review');
		assert.strictEqual(plan.approval.knowledgeBaseChange, false);
	});

	test('deduplicates existing knowledge and ignores insufficient patterns', () => {
		const plan = buildReviewKnowledgeSteward({
			patterns: [
				pattern({ id: 'existing', total: 5, recurring: 3 }),
				pattern({ id: 'small', total: 2, recurring: 2 }),
			],
			existingKnowledgeIds: ['existing'],
		});
		assert.strictEqual(plan.status, 'none');
		assert.deepStrictEqual(plan.recommendations, []);
		assert.strictEqual(plan.requiresApproval, false);
	});

	test('uses aggregate lifecycle signals when no pattern signals are supplied', () => {
		const plan = buildReviewKnowledgeSteward({
			lifecycle: { totalFindings: 20, dismissedFalsePositives: 6, recurring: 4, resolved: 1 },
		});
		const ids = plan.recommendations.map(item => item.id);
		assert.ok(ids.includes('lifecycle-false-positive-guidance'));
		assert.ok(ids.includes('lifecycle-recurring-guidance'));
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
	});

	test('bounds recommendations and keeps aggregate-only output', () => {
		const patterns = Array.from({ length: 12 }, (_, index) => ({
			...pattern({ id: `pattern-${index}`, recurring: 4 }),
			message: 'private review text',
		}));
		const plan = buildReviewKnowledgeSteward({ patterns });
		assert.strictEqual(plan.recommendations.length, 5);
		assert.strictEqual(plan.omittedRecommendations, 7);
		const serialized = JSON.stringify(plan);
		assert.strictEqual(serialized.includes('private review text'), false);
		assert.strictEqual(serialized.includes('raw benchmark error'), false);
	});
});
