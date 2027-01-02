import * as assert from 'assert';
import {
	buildRemediationRiskScore,
	formatRemediationRiskSummary,
	type RemediationRiskPattern,
} from '../core/remediationRiskScore';

function pattern(overrides: Partial<RemediationRiskPattern> = {}): RemediationRiskPattern {
	return {
		id: 'ci-retry',
		kind: 'finding',
		failureStage: 'pre_apply_verification',
		attempts: 1,
		outcomes: 1,
		recovered: 0,
		recurring: 1,
		testFirstIncomplete: 1,
		preApplyFailed: 1,
		dependencies: [],
		validation: 'explicit_approval',
		approvalRequired: true,
		...overrides,
	};
}

suite('Agentic Remediation Risk Score Test Suite', () => {
	test('scores and ranks high-risk retry evidence with category-only reasons', () => {
		const plan = buildRemediationRiskScore({ patterns: [pattern()] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.items.length, 1);
		assert.strictEqual(plan.items[0].score, 70);
		assert.strictEqual(plan.items[0].band, 'high');
		assert.ok(plan.items[0].reasonCategories.includes('pre_apply_failed'));
		assert.ok(plan.items[0].reasonCategories.includes('unrecovered_outcomes'));
		assert.ok(plan.items[0].reasonCategories.includes('test_first_incomplete'));
		assert.ok(plan.items[0].reasonCategories.includes('approval_required'));
		assert.strictEqual((plan.items[0] as any).reason, undefined);
		assert.strictEqual(plan.metrics.high, 1);
		assert.strictEqual(plan.metrics.maxScore, 70);
		assert.strictEqual(plan.approval.retry, false);
		assert.match(formatRemediationRiskSummary(plan), /Read-only risk scoring/);
		assert.strictEqual(JSON.stringify(plan).includes('private finding text'), false);
	});

	test('clamps critical scores and bounds reason categories', () => {
		const plan = buildRemediationRiskScore({
			patterns: [pattern({
				id: 'ci-critical',
				failureStage: 'apply',
				attempts: 2,
				outcomes: 2,
				recurring: 2,
				testFirstIncomplete: 2,
				postApplyFailed: 1,
				dependencies: ['step-a', 'step-b', 'step-c'],
				validation: 'manual_review',
				approvalRequired: true,
				manualReview: true,
				verifiedApplied: true,
			})],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.items[0].score, 100);
		assert.strictEqual(plan.items[0].band, 'critical');
		assert.strictEqual(plan.items[0].reasonCategories.length, 8);
		assert.ok(plan.items[0].omittedReasonCategories > 0);
		assert.strictEqual(plan.metrics.critical, 1);
		assert.strictEqual(plan.metrics.manualReview, 1);
	});

	test('gives recovered verified evidence a low risk and preserves playbook metadata', () => {
		const recovered = buildRemediationRiskScore({
			patterns: [pattern({
				id: 'ci-recovered',
				failureStage: undefined,
				attempts: 1,
				outcomes: 1,
				recovered: 1,
				recurring: 0,
				testFirstIncomplete: 0,
				preApplyFailed: 0,
				preApplyPassed: 1,
				postApplyPassed: 1,
				validation: 'none',
				approvalRequired: false,
				verifiedApplied: true,
			})],
		});
		assert.strictEqual(recovered.status, 'complete');
		assert.strictEqual(recovered.requiresApproval, false);
		assert.strictEqual(recovered.items[0].score, 0);
		assert.strictEqual(recovered.items[0].band, 'low');
		assert.ok(recovered.items[0].reasonCategories.includes('recovered_evidence'));

		const playbook = buildRemediationRiskScore({
			patterns: [pattern({
				id: 'playbook-step',
				kind: 'playbook',
				playbookId: 'rec-pattern',
				failureStage: 'apply',
				outcomes: 2,
				recurring: 2,
				postApplyFailed: 1,
				dependencies: ['step-a', 'step-b'],
				validation: 'benchmark',
			})],
		});
		assert.strictEqual(playbook.items[0].kind, 'playbook');
		assert.strictEqual(playbook.items[0].playbookId, 'rec-pattern');
		assert.deepStrictEqual(playbook.items[0].dependencies, ['step-a', 'step-b']);
		assert.strictEqual(playbook.items[0].validation, 'benchmark');
		assert.strictEqual(playbook.status, 'approval_required');
	});

	test('caps ranked items and handles empty input', () => {
		const patterns = Array.from({ length: 25 }, (_, index) => pattern({
			id: `ci-${index}`,
			validation: 'none',
			approvalRequired: false,
			testFirstIncomplete: 0,
			preApplyFailed: 0,
		}));
		const plan = buildRemediationRiskScore({ patterns });
		assert.strictEqual(plan.metrics.totalPatterns, 25);
		assert.strictEqual(plan.metrics.totalItems, 20);
		assert.strictEqual(plan.metrics.omittedItems, 5);
		assert.strictEqual(plan.status, 'partial');
		assert.strictEqual(plan.items.length, 20);
		assert.ok(plan.items.every((item, index) => index === 0 || plan.items[index - 1].score >= item.score));

		const empty = buildRemediationRiskScore();
		assert.strictEqual(empty.status, 'none');
		assert.deepStrictEqual(empty.items, []);
		assert.strictEqual(empty.metrics.totalPatterns, 0);
		assert.strictEqual(empty.metrics.averageScore, 0);
		assert.strictEqual(empty.approval.providerCalls, false);
	});
});
