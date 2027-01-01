import * as assert from 'assert';
import {
	buildRemediationPlaybook,
	formatRemediationPlaybookSummary,
	type RemediationPlaybookPattern,
} from '../core/remediationPlaybook';

function pattern(overrides: Partial<RemediationPlaybookPattern> = {}): RemediationPlaybookPattern {
	return {
		id: 'ci-retry',
		strategy: 'retry',
		validation: 'explicit_approval',
		findingIds: ['ci-retry'],
		jobIds: ['job-1'],
		targetJobId: 'job-1',
		...overrides,
	};
}

suite('Agentic Remediation Playbook Test Suite', () => {
	test('builds a bounded retry playbook with verification dependency and approval gates', () => {
		const plan = buildRemediationPlaybook({ patterns: [pattern()] });
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.steps.length, 2);
		assert.deepStrictEqual(plan.steps.map(step => step.type), ['verify', 'retry']);
		assert.deepStrictEqual(plan.steps[0].dependsOn, []);
		assert.deepStrictEqual(plan.steps[1].dependsOn, [plan.steps[0].id]);
		assert.ok(plan.steps.every(step => step.approvalRequired === true));
		assert.strictEqual(plan.metrics.retry, 1);
		assert.strictEqual(plan.metrics.verify, 1);
		assert.strictEqual(plan.approval.retry, false);
		assert.strictEqual(plan.approval.verificationExecution, false);
		assert.match(formatRemediationPlaybookSummary(plan), /Read-only remediation playbook/);
		assert.strictEqual(JSON.stringify(plan).includes('private finding text'), false);
	});

	test('builds test-first, verification, apply, and optional rollout steps in order', () => {
		const testFirst = pattern({
			id: 'ci-test-first',
			strategy: 'test_first',
			findingIds: ['ci-test-first'],
			jobIds: ['job-1'],
			targetJobId: undefined,
			verifiedApplied: true,
		});
		const plan = buildRemediationPlaybook({ patterns: [testFirst], evaluateRollout: true });
		assert.deepStrictEqual(plan.steps.map(step => step.type), ['test_first', 'verify', 'apply', 'rollout']);
		assert.deepStrictEqual(plan.steps[1].dependsOn, [plan.steps[0].id]);
		assert.deepStrictEqual(plan.steps[2].dependsOn, [plan.steps[1].id]);
		assert.deepStrictEqual(plan.steps[3].dependsOn, [plan.steps[2].id]);
		assert.strictEqual(plan.metrics.testFirst, 1);
		assert.strictEqual(plan.metrics.apply, 1);
		assert.strictEqual(plan.metrics.rollout, 1);
		assert.strictEqual(plan.evaluateRollout, true);
		assert.strictEqual(plan.approval.rollout, false);

		const withoutRollout = buildRemediationPlaybook({ patterns: [testFirst] });
		assert.deepStrictEqual(withoutRollout.steps.map(step => step.type), ['test_first', 'verify', 'apply']);
	});

	test('keeps manual review and benchmark verification gates', () => {
		const manual = buildRemediationPlaybook({
			patterns: [pattern({ strategy: 'manual_review', validation: 'manual_review' })],
		});
		assert.strictEqual(manual.status, 'manual_review');
		assert.strictEqual(manual.steps.length, 1);
		assert.strictEqual(manual.steps[0].type, 'verify');
		assert.strictEqual(manual.steps[0].validation, 'manual_review');
		assert.strictEqual(manual.steps[0].status, 'manual_review');

		const benchmark = buildRemediationPlaybook({
			patterns: [pattern({ strategy: 'verify', validation: 'benchmark' })],
		});
		assert.strictEqual(benchmark.status, 'approval_required');
		assert.strictEqual(benchmark.steps[0].validation, 'benchmark');
		assert.strictEqual(benchmark.steps[0].reasonCategory, 'benchmark_validation');

		const testFirstBenchmark = buildRemediationPlaybook({
			patterns: [pattern({ strategy: 'test_first', validation: 'benchmark' })],
		});
		assert.ok(testFirstBenchmark.steps.every(step => step.validation === 'benchmark'));
	});

	test('only proposes monitor rollout steps with verified applied evidence', () => {
		const monitor = pattern({ id: 'ci-monitor', strategy: 'monitor', validation: 'none', verifiedApplied: true });
		const plan = buildRemediationPlaybook({ patterns: [monitor], evaluateRollout: true });
		assert.deepStrictEqual(plan.steps.map(step => step.type), ['verify', 'rollout']);
		assert.deepStrictEqual(plan.steps[1].dependsOn, [plan.steps[0].id]);

		const noEvidence = buildRemediationPlaybook({
			patterns: [pattern({ ...monitor, verifiedApplied: false })],
			evaluateRollout: true,
		});
		assert.deepStrictEqual(noEvidence.steps, []);
		assert.strictEqual(noEvidence.status, 'partial');
		assert.strictEqual(noEvidence.requiresApproval, false);
	});

	test('caps patterns and steps and handles empty input', () => {
		const patterns = Array.from({ length: 12 }, (_, index) => pattern({ id: `ci-${index}` }));
		const plan = buildRemediationPlaybook({ patterns });
		assert.strictEqual(plan.metrics.totalPatterns, 10);
		assert.strictEqual(plan.metrics.totalSteps, 5);
		assert.strictEqual(plan.metrics.omittedPatterns, 2);
		assert.strictEqual(plan.metrics.omittedSteps, 15);
		assert.strictEqual(plan.steps.length, 5);
		assert.strictEqual(new Set(plan.steps.map(step => step.id)).size, 5);

		const empty = buildRemediationPlaybook();
		assert.strictEqual(empty.status, 'none');
		assert.deepStrictEqual(empty.steps, []);
		assert.strictEqual(empty.metrics.totalPatterns, 0);
		assert.strictEqual(empty.requiresApproval, false);
		assert.strictEqual(empty.approval.providerCalls, false);
	});
});
