import * as assert from 'assert';
import type { AgentJob, AgentJobStatus } from '../core/agentJobs';
import { buildEvidenceGraph, type EvidenceKnowledgeSignal, type EvidenceRolloutSignal } from '../core/evidenceGraph';
import { buildDecisionAudit, formatDecisionAuditSummary } from '../core/decisionAudit';
import { buildSafetyGovernor, type SafetyActionRequest } from '../core/safetyGovernor';

function makeJob(
	id: string,
	status: AgentJobStatus,
	findingId = `ci-${id}`,
	overrides: Partial<AgentJob> = {},
): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		...overrides,
	};
}

function makeApplied(id: string, findingId: string): AgentJob {
	return makeJob(id, 'applied', findingId, {
		verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		postApplyVerification: { ran: true, passed: true, summary: 'raw-post-apply-secret' },
	});
}

function rollout(job: AgentJob, runId: string, overrides: Partial<EvidenceRolloutSignal> = {}): EvidenceRolloutSignal {
	return {
		runId,
		jobId: job.id,
		findingId: job.finding.id,
		candidateId: 'candidate-a',
		status: 'completed',
		decision: 'promote',
		sampleSize: 5,
		totalExpected: 10,
		...overrides,
	};
}

function knowledge(job: AgentJob, id: string, overrides: Partial<EvidenceKnowledgeSignal> = {}): EvidenceKnowledgeSignal {
	return {
		id,
		patternId: job.finding.id,
		findingIds: [job.finding.id],
		jobIds: [job.id],
		kind: 'rule',
		validation: 'benchmark',
		status: 'approval_required',
		...overrides,
	};
}

suite('Agentic Review Decision Audit Test Suite', () => {
	test('aggregates safety decisions, bottlenecks, manual categories, and evidence summaries', () => {
		const retry = makeJob('job-retry', 'verification_failed', 'ci-retry', {
			verification: { ran: true, passed: false, summary: 'raw-verification-secret' },
		});
		const active = makeJob('job-active', 'running', 'ci-active');
		const applied = makeApplied('job-applied', 'ci-applied');
		const failed = makeJob('job-failed', 'verification_failed', 'ci-failed', {
			verification: { ran: true, passed: false, summary: 'raw-failed-secret' },
		});
		const approval = makeJob('job-approval', 'approval_required', 'ci-approval', {
			verification: { ran: true, passed: true, summary: 'raw-approval-secret' },
		});
		const jobs = [retry, active, applied, failed, approval];
		const actions: SafetyActionRequest[] = [
			{ id: 'retry-allowed', type: 'retry', jobId: retry.id },
			{ id: 'retry-blocked', type: 'retry', jobId: active.id },
			{ id: 'apply-ready', type: 'apply', jobId: approval.id },
		];
		const safety = buildSafetyGovernor({ jobs, actions });
		const graph = buildEvidenceGraph({
			jobs,
			rollouts: [rollout(applied, 'run-promote'), rollout(applied, 'run-running', { status: 'running', decision: 'continue' })],
			knowledge: [knowledge(applied, 'rec-manual', { validation: 'manual_review', status: 'none' })],
		});
		const plan = buildDecisionAudit({ safety, graph });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.metrics.totalActions, 3);
		assert.strictEqual(plan.metrics.allowWithApproval, 2);
		assert.strictEqual(plan.metrics.blockedActions, 1);
		assert.strictEqual(plan.metrics.totalNodes, 18);
		assert.strictEqual(plan.actions.length, 3);
		assert.deepStrictEqual(plan.actions.map(action => action.reasonCategory), ['retry_ready', 'active_or_approval', 'apply_ready']);
		assert.ok(plan.bottlenecks.length > 0);
		assert.ok(plan.bottlenecks.every(bottleneck => /^audit-(safety|graph)-[a-f0-9]{8}$/.test(bottleneck.id)));
		assert.strictEqual(plan.bottlenecks.find(bottleneck => bottleneck.nodeId === 'rollout-run-promote')?.kind, 'approval');
		assert.strictEqual(plan.bottlenecks.find(bottleneck => bottleneck.nodeId === 'rollout-run-running')?.kind, 'manual_review');
		const categories = plan.manualReview.map(group => group.category);
		assert.ok(categories.includes('verification_failed'));
		assert.ok(categories.includes('verification_incomplete'));
		assert.ok(categories.includes('manual_review'));
		assert.strictEqual(plan.evidence.length, 5);
		assert.strictEqual(plan.evidence.find(item => item.kind === 'remediation')?.total, 5);
		assert.strictEqual(plan.approval.rollout, false);
		assert.strictEqual(plan.approval.knowledgeChange, false);
		assert.match(formatDecisionAuditSummary(plan), /Read-only decision audit/);
		const serialized = JSON.stringify(plan);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret', 'raw-failed-secret', 'raw-approval-secret']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
	});

	test('distinguishes blocked-only and empty audits', () => {
		const active = makeJob('job-active', 'running', 'ci-active');
		const safety = buildSafetyGovernor({
			jobs: [active],
			actions: [{ id: 'retry-blocked', type: 'retry', jobId: active.id }],
		});
		const graph = buildEvidenceGraph({ jobs: [active] });
		const blocked = buildDecisionAudit({ safety, graph });
		assert.strictEqual(blocked.status, 'blocked');
		assert.strictEqual(blocked.requiresApproval, false);
		assert.strictEqual(blocked.metrics.blockedActions, 1);

		const empty = buildDecisionAudit();
		assert.strictEqual(empty.status, 'partial');
		assert.deepStrictEqual(empty.actions, []);
		assert.deepStrictEqual(empty.bottlenecks, []);
		assert.strictEqual(empty.metrics.totalActions, 0);
		assert.strictEqual(empty.metrics.totalNodes, 0);
		assert.strictEqual(empty.evidence.length, 5);
	});

	test('bounds bottlenecks and manual-review groups without raw content', () => {
		const jobs = Array.from({ length: 20 }, (_, index) => makeApplied(`job-${index}`, `ci-${index}`));
		const actions = Array.from({ length: 25 }, (_, index): SafetyActionRequest => ({
			id: `action-${index}`,
			type: 'retry',
			jobId: `missing-${index}`,
		}));
		const safety = buildSafetyGovernor({ actions });
		const graph = buildEvidenceGraph({
			jobs,
			rollouts: jobs.map((job, index) => rollout(job, `run-${index}`)),
			knowledge: jobs.map((job, index) => knowledge(job, `rec-${index}`, { validation: 'manual_review', status: 'none' })),
		});
		const plan = buildDecisionAudit({ safety, graph });
		assert.strictEqual(plan.actions.length, 20);
		assert.strictEqual(plan.bottlenecks.length, 20);
		assert.ok(plan.metrics.omittedBottlenecks > 0);
		assert.ok(plan.manualReview.length <= 20);
		assert.ok(plan.metrics.manualReviewCategories >= plan.manualReview.length);
		assert.strictEqual(plan.metrics.totalNodes, 100);
		assert.strictEqual(JSON.stringify(plan).includes('private finding text'), false);
	});
});
