import * as assert from 'assert';
import {
	buildRemediationPortfolio,
	formatRemediationPortfolioSummary,
	type RemediationPortfolioCandidate,
} from '../core/remediationPortfolioPlanner';

function candidate(overrides: Partial<RemediationPortfolioCandidate> = {}): RemediationPortfolioCandidate {
	return {
		id: 'step-retry',
		type: 'retry',
		riskScore: 70,
		riskBand: 'high',
		attempts: 1,
		dependencies: [],
		validation: 'explicit_approval',
		approvalRequired: true,
		...overrides,
	};
}

suite('Agentic Remediation Portfolio Planner Test Suite', () => {
	test('selects dependency chains in execution order with budget totals', () => {
		const plan = buildRemediationPortfolio({
			candidates: [
				candidate({ id: 'retry', type: 'retry', riskScore: 90, dependencies: ['verify'], attempts: 1 }),
				candidate({ id: 'apply', type: 'apply', riskScore: 80, dependencies: ['retry'] }),
				candidate({ id: 'verify', type: 'verify', riskScore: 60, dependencies: [] }),
			],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.deepStrictEqual(plan.selections.map(item => item.id), ['verify', 'retry', 'apply']);
		assert.deepStrictEqual(plan.selections[1].dependencies, ['verify']);
		assert.deepStrictEqual(plan.selections[2].dependencies, ['retry']);
		assert.strictEqual(plan.metrics.selected, 3);
		assert.strictEqual(plan.metrics.budget.attempts.used, 1);
		assert.strictEqual(plan.metrics.budget.attempts.limit, 2);
		assert.strictEqual(plan.metrics.budget.jobs.limit, 2);
		assert.strictEqual(plan.approval.retry, false);
		assert.match(formatRemediationPortfolioSummary(plan), /Read-only portfolio planning/);
		assert.strictEqual(JSON.stringify(plan).includes('private finding text'), false);
	});

	test('separates manual review and dependency-blocked candidates', () => {
		const plan = buildRemediationPortfolio({
			candidates: [
				candidate({ id: 'manual', type: 'verify', riskScore: 95, validation: 'manual_review', manualReview: true }),
				candidate({ id: 'dependent', type: 'retry', riskScore: 90, dependencies: ['manual'] }),
				candidate({ id: 'independent', type: 'verify', riskScore: 50, riskBand: 'medium', validation: 'none', approvalRequired: false }),
			],
		});
		assert.strictEqual(plan.status, 'manual_review');
		assert.deepStrictEqual(plan.selections.map(item => item.id), ['independent']);
		assert.deepStrictEqual(plan.manualReview.map(item => item.id), ['manual']);
		assert.deepStrictEqual(plan.blocked.map(item => item.id), ['dependent']);
		assert.strictEqual(plan.blocked[0].reasonCategory, 'dependency_blocked');
		assert.strictEqual(plan.metrics.manualReview, 1);
		assert.strictEqual(plan.metrics.blocked, 1);
		assert.strictEqual(plan.requiresApproval, true);
	});

	test('blocks exhausted retry budgets without executing them', () => {
		const plan = buildRemediationPortfolio({
			candidates: [candidate({ attempts: 2, riskScore: 90 })],
		});
		assert.strictEqual(plan.status, 'partial');
		assert.deepStrictEqual(plan.selections, []);
		assert.strictEqual(plan.blocked.length, 1);
		assert.strictEqual(plan.blocked[0].reasonCategory, 'budget_exhausted');
		assert.strictEqual(plan.blocked[0].budget.remaining, 0);
		assert.strictEqual(plan.requiresApproval, false);
		assert.strictEqual(plan.approval.retry, false);
	});

	test('caps selections at five and reports omitted candidates', () => {
		const candidates = Array.from({ length: 8 }, (_, index) => candidate({
			id: `step-${index}`,
			riskScore: 80 - index,
			riskBand: index < 2 ? 'high' : 'medium',
			attempts: 0,
		}));
		const plan = buildRemediationPortfolio({ candidates });
		assert.strictEqual(plan.selections.length, 5);
		assert.strictEqual(plan.metrics.totalCandidates, 8);
		assert.strictEqual(plan.metrics.selected, 5);
		assert.strictEqual(plan.metrics.omitted, 3);
		assert.strictEqual(plan.metrics.budget.attempts.limit, 10);
		assert.strictEqual(plan.metrics.budget.attempts.remaining, 10);

		const empty = buildRemediationPortfolio();
		assert.strictEqual(empty.status, 'none');
		assert.deepStrictEqual(empty.selections, []);
		assert.deepStrictEqual(empty.manualReview, []);
		assert.deepStrictEqual(empty.blocked, []);
		assert.strictEqual(empty.metrics.totalCandidates, 0);
		assert.strictEqual(empty.approval.providerCalls, false);
	});
});
