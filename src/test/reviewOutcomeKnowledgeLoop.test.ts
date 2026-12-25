import * as assert from 'assert';
import type { AgentJob } from '../core/agentJobs';
import { buildRemediationOutcomeLearning } from '../core/remediationOutcomeLearner';
import {
	buildReviewOutcomeKnowledgeLoop,
	formatReviewOutcomeKnowledgeLoopSummary,
	type ReviewOutcomeKnowledgeSignal,
} from '../core/reviewOutcomeKnowledgeLoop';

const zeroCiFeedback = {
	failedFindings: 0,
	manualReview: 0,
	retryRecommended: 0,
	recoveredFindings: 0,
	recoveryRate: 0,
};

function remediationJob(id: string, findingId: string): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text' },
		status: 'no_fix',
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}

function outcome(overrides: Partial<ReviewOutcomeKnowledgeSignal> = {}): ReviewOutcomeKnowledgeSignal {
	return {
		failureStage: 'generate',
		outcomes: 4,
		recovered: 1,
		findingIds: ['ci-one', 'ci-two'],
		jobIds: ['job-one', 'job-two'],
		fileGlob: 'src/**',
		category: 'security',
		testFirstComplete: 1,
		testFirstIncomplete: 2,
		postApplyPassed: 1,
		postApplyFailed: 1,
		...overrides,
	};
}

suite('Agentic Review Outcome Knowledge Loop Test Suite', () => {
	test('maps F-070 outcome patterns into approval-gated knowledge rules', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({ outcomes: [outcome()] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
		assert.strictEqual(plan.outcomes[0].id, 'outcome-generate');
		assert.strictEqual(plan.outcomes[0].total, 4);
		assert.strictEqual(plan.outcomes[0].recurring, 3);
		assert.strictEqual(plan.outcomes[0].resolved, 1);
		assert.deepStrictEqual(plan.outcomes[0].findingIds, ['ci-one', 'ci-two']);
		assert.deepStrictEqual(plan.outcomes[0].jobIds, ['job-one', 'job-two']);
		assert.strictEqual(plan.outcomeMetrics.totalFindings, 4);
		assert.strictEqual(plan.outcomeMetrics.failedFindings, 3);
		assert.strictEqual(plan.outcomeMetrics.recoveredFindings, 1);
		assert.strictEqual(plan.outcomeMetrics.recoveryRate, 0.25);
		assert.strictEqual(plan.outcomeMetrics.testFirstComplete, 1);
		assert.strictEqual(plan.outcomeMetrics.postApplyFailed, 1);
		assert.strictEqual(plan.metrics.ciFeedback.manualReview, 3);
		const rule = plan.recommendations.find(item => item.id === 'recurring-outcome-generate');
		assert.strictEqual(rule?.kind, 'rule');
		assert.strictEqual(rule?.validation, 'benchmark');
		assert.deepStrictEqual(rule?.target, {
			patternId: 'outcome-generate',
			fileGlob: 'src/**',
			category: 'security',
		});
		assert.ok(plan.recommendations.some(item => item.id === 'review-remediation-before-knowledge'));
		assert.strictEqual(plan.approval.knowledgeBaseChange, false);
		assert.strictEqual(plan.approval.rulesChange, false);
		assert.strictEqual(plan.approval.retry, false);
		assert.strictEqual(plan.approval.apply, false);
		assert.match(formatReviewOutcomeKnowledgeLoopSummary(plan), /Read-only outcome knowledge loop/);
	});

	test('accepts sanitized F-070 patterns directly', () => {
		const remediation = buildRemediationOutcomeLearning({
			jobs: [
				remediationJob('job-1', 'ci-one'),
				remediationJob('job-2', 'ci-two'),
				remediationJob('job-3', 'ci-three'),
			],
		});
		const plan = buildReviewOutcomeKnowledgeLoop({ outcomes: remediation.patterns });
		assert.strictEqual(plan.outcomes[0].id, 'outcome-generate');
		assert.strictEqual(plan.outcomes[0].total, 3);
		assert.strictEqual(plan.outcomes[0].recurring, 3);
		assert.strictEqual(plan.outcomes[0].resolved, 0);
		assert.ok(plan.recommendations.some(item => item.id === 'recurring-outcome-generate'));
		assert.ok(plan.recommendations.some(item => item.id === 'review-remediation-before-knowledge'));
	});

	test('accepts F-066 aggregate patterns and benchmark evidence', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{
				id: 'sql-migration',
				fileGlob: '**/*.sql',
				category: 'security',
				total: 10,
				recurring: 4,
				resolved: 1,
			}],
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.4,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.6,
				averageScore: 0.4,
			}],
			ciFeedback: zeroCiFeedback,
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.validation, 'benchmark');
		assert.ok(plan.recommendations.some(item => item.id === 'recurring-sql-migration'));
		assert.ok(plan.recommendations.some(item => item.id === 'benchmark-guidance-model-a'));
		assert.strictEqual(plan.outcomes[0].id, 'sql-migration');
	});

	test('deduplicates existing knowledge IDs and ignores insufficient evidence', () => {
		const existing = buildReviewOutcomeKnowledgeLoop({
			outcomes: [outcome()],
			existingKnowledgeIds: ['outcome-generate'],
			ciFeedback: zeroCiFeedback,
		});
		assert.strictEqual(existing.status, 'none');
		assert.deepStrictEqual(existing.recommendations, []);

		const insufficient = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{ id: 'small', total: 2, recurring: 2 }],
			ciFeedback: zeroCiFeedback,
		});
		assert.strictEqual(insufficient.status, 'none');
		assert.deepStrictEqual(insufficient.recommendations, []);
	});

	test('preserves manual review for false-positive knowledge recommendations', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{ id: 'noisy-sql', total: 10, falsePositives: 4 }],
			ciFeedback: zeroCiFeedback,
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.validation, 'manual_review');
		assert.strictEqual(plan.recommendations[0].validation, 'manual_review');
		assert.strictEqual(plan.approval.knowledgeBaseChange, false);
	});

	test('uses the raw recovery rate for the CI manual-review gate', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{ failureStage: 'pre_apply_verification', outcomes: 10000, recovered: 4999 }],
		});
		assert.ok(plan.outcomeMetrics.recoveryRate < 0.5);
		assert.ok(plan.recommendations.some(item => item.id === 'review-remediation-before-knowledge'));
		assert.strictEqual(plan.validation, 'benchmark_and_manual_review');
	});

	test('routes incomplete test-first and post-apply evidence to manual review', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{
				id: 'recovered-pattern',
				total: 4,
				recurring: 0,
				resolved: 4,
				testFirstIncomplete: 1,
				postApplyFailed: 1,
			}],
		});
		assert.strictEqual(plan.metrics.ciFeedback.manualReview, 2);
		assert.ok(plan.recommendations.some(item => item.id === 'review-remediation-before-knowledge'));
		assert.strictEqual(plan.status, 'manual_review');
	});

	test('excludes raw jobs, findings, fixes, cases, and verification output', () => {
		const plan = buildReviewOutcomeKnowledgeLoop({
			outcomes: [{
				...outcome(),
				message: 'private finding message',
				diff: 'private diff',
				cases: [{ error: 'raw benchmark error' }],
				verification: { summary: 'raw verification output' },
				job: { fix: { code: 'generated fix secret' } },
			} as ReviewOutcomeKnowledgeSignal],
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.8,
				cases: [{ error: 'raw benchmark case' }],
			} as never],
		});
		const serialized = JSON.stringify(plan);
		for (const secret of ['private finding message', 'private diff', 'raw benchmark error', 'raw verification output', 'generated fix secret', 'raw benchmark case']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
	});

	test('bounds patterns and references and handles empty input', () => {
		const patterns = Array.from({ length: 25 }, (_, index) => ({
			id: `pattern-${index}`,
			total: 3,
			recurring: 3,
			findingIds: Array.from({ length: 25 }, (_, reference) => `ci-${reference}`),
		}));
		const plan = buildReviewOutcomeKnowledgeLoop({ outcomes: patterns, ciFeedback: zeroCiFeedback });
		assert.strictEqual(plan.outcomes.length, 20);
		assert.strictEqual(plan.outcomeMetrics.totalPatterns, 20);
		assert.ok(plan.outcomes.every(pattern => (pattern.findingIds?.length ?? 0) <= 20));
		assert.strictEqual(plan.recommendations.length <= 5, true);

		const empty = buildReviewOutcomeKnowledgeLoop();
		assert.strictEqual(empty.status, 'none');
		assert.deepStrictEqual(empty.outcomes, []);
		assert.strictEqual(empty.outcomeMetrics.totalFindings, 0);
		assert.strictEqual(empty.approval.providerCalls, false);
	});
});
