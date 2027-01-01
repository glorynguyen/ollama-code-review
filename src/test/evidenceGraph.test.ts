import * as assert from 'assert';
import type { AgentJob, AgentJobStatus } from '../core/agentJobs';
import {
	buildEvidenceGraph,
	formatEvidenceGraphSummary,
	type EvidenceKnowledgeSignal,
	type EvidenceRolloutSignal,
} from '../core/evidenceGraph';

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

function at(job: AgentJob, second: number): AgentJob {
	job.createdAt = `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;
	job.updatedAt = job.createdAt;
	return job;
}

function makeApplied(id: string, findingId: string): AgentJob {
	return makeJob(id, 'applied', findingId, {
		verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		postApplyVerification: { ran: true, passed: true, summary: 'raw-post-apply-secret' },
	});
}

function rollout(overrides: Partial<EvidenceRolloutSignal> = {}): EvidenceRolloutSignal {
	return {
		runId: 'run-1',
		jobId: 'job-1',
		findingId: 'ci-one',
		candidateId: 'candidate-a',
		status: 'completed',
		decision: 'promote',
		sampleSize: 5,
		totalExpected: 10,
		...overrides,
	};
}

function knowledge(overrides: Partial<EvidenceKnowledgeSignal> = {}): EvidenceKnowledgeSignal {
	return {
		id: 'rec-1',
		patternId: 'ci-one',
		findingIds: ['ci-one'],
		jobIds: ['job-1'],
		kind: 'rule',
		validation: 'benchmark',
		status: 'approval_required',
		...overrides,
	};
}

suite('Agentic Review Evidence Graph Test Suite', () => {
	test('links review, remediation, verification, rollout, and knowledge with stable aggregate output', () => {
		const applied = makeApplied('job-1', 'ci-one');
		const plan = buildEvidenceGraph({
			jobs: [applied],
			rollouts: [rollout()],
			knowledge: [knowledge()],
		});
		assert.strictEqual(plan.status, 'approval_required');
		assert.strictEqual(plan.requiresApproval, true);
		assert.strictEqual(plan.dryRun, true);
		assert.strictEqual(plan.metrics.reviews, 1);
		assert.strictEqual(plan.metrics.remediations, 1);
		assert.strictEqual(plan.metrics.verifications, 1);
		assert.strictEqual(plan.metrics.rollouts, 1);
		assert.strictEqual(plan.metrics.knowledge, 1);
		assert.strictEqual(plan.metrics.nodes, 5);
		assert.strictEqual(plan.metrics.edges, 6);
		assert.strictEqual(plan.metrics.approvalRequired, 2);
		assert.strictEqual(plan.metrics.manualReview, 0);
		assert.deepStrictEqual(plan.nodes.map(node => node.id), [
			'review-ci-one',
			'remediation-job-1',
			'verification-job-1',
			'rollout-run-1',
			'knowledge-rec-1',
		]);
		assert.strictEqual(plan.nodes.find(node => node.kind === 'review')?.status, 'passed');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'verification')?.status, 'passed');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'rollout')?.status, 'promote');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'rollout')?.validation, 'benchmark');
		assert.deepStrictEqual(plan.nodes.find(node => node.kind === 'knowledge')?.dependencies, ['review-ci-one', 'remediation-job-1']);
		assert.strictEqual(plan.approval.rollout, false);
		assert.strictEqual(plan.approval.knowledgeChange, false);
		assert.match(formatEvidenceGraphSummary(plan), /Read-only evidence graph/);
		const serialized = JSON.stringify(plan);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'raw-post-apply-secret']) {
			assert.strictEqual(serialized.includes(secret), false);
		}
	});

	test('marks failed verification and missing evidence for manual review', () => {
		const failed = makeJob('job-failed', 'verification_failed', 'ci-failed', {
			verification: { ran: true, passed: false, summary: 'raw-verification-secret' },
			error: 'raw-runtime-secret',
		});
		const plan = buildEvidenceGraph({ jobs: [failed] });
		assert.strictEqual(plan.status, 'manual_review');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'review')?.status, 'failed');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'remediation')?.status, 'failed');
		assert.strictEqual(plan.nodes.find(node => node.kind === 'verification')?.status, 'failed');
		assert.strictEqual(plan.metrics.failed, 3);
		assert.strictEqual(plan.metrics.manualReview, 3);
		assert.strictEqual(JSON.stringify(plan).includes('raw-runtime-secret'), false);
	});

	test('preserves running, approval, and cancellation states', () => {
		const running = makeJob('job-running', 'running', 'ci-running');
		const partial = buildEvidenceGraph({ jobs: [running] });
		assert.strictEqual(partial.status, 'partial');
		assert.strictEqual(partial.nodes.find(node => node.kind === 'review')?.status, 'running');
		assert.strictEqual(partial.nodes.find(node => node.kind === 'verification')?.status, 'not_run');

		const approval = makeJob('job-approval', 'approval_required', 'ci-approval', {
			verification: { ran: true, passed: true, summary: 'raw-verification-secret' },
		});
		const approvalPlan = buildEvidenceGraph({ jobs: [approval] });
		assert.strictEqual(approvalPlan.status, 'approval_required');
		assert.strictEqual(approvalPlan.requiresApproval, true);
		assert.strictEqual(approvalPlan.nodes.find(node => node.kind === 'remediation')?.validation, 'explicit_approval');
		assert.strictEqual(approvalPlan.nodes.find(node => node.kind === 'verification')?.status, 'passed');

		const cancelled = makeJob('job-cancelled', 'cancelled', 'ci-cancelled');
		const cancelledPlan = buildEvidenceGraph({ jobs: [cancelled] });
		assert.strictEqual(cancelledPlan.status, 'manual_review');
		assert.strictEqual(cancelledPlan.nodes.find(node => node.kind === 'remediation')?.status, 'cancelled');
	});

	test('marks rollout and knowledge nodes with incomplete stable linkage', () => {
		const missingRollout = buildEvidenceGraph({
			rollouts: [rollout({ jobId: undefined, findingId: undefined })],
		});
		assert.strictEqual(missingRollout.status, 'manual_review');
		assert.strictEqual(missingRollout.nodes[0].status, 'manual_review');
		assert.match(missingRollout.nodes[0].reason ?? '', /not present/);

		const missingKnowledge = buildEvidenceGraph({
			knowledge: [knowledge({ patternId: undefined, findingIds: undefined, jobIds: undefined })],
		});
		assert.strictEqual(missingKnowledge.status, 'manual_review');
		assert.strictEqual(missingKnowledge.nodes[0].status, 'manual_review');
		assert.match(missingKnowledge.nodes[0].reason ?? '', /stable evidence linkage/);
	});

	test('keeps running rollout and manual knowledge evidence gated', () => {
		const applied = makeApplied('job-1', 'ci-one');
		const running = buildEvidenceGraph({
			jobs: [applied],
			rollouts: [rollout({ status: 'running', decision: 'continue' })],
		});
		const rolloutNode = running.nodes.find(node => node.kind === 'rollout');
		assert.strictEqual(rolloutNode?.status, 'insufficient_evidence');
		assert.strictEqual(rolloutNode?.validation, 'manual_review');
		assert.strictEqual(rolloutNode?.approvalRequired, true);
		assert.strictEqual(running.status, 'manual_review');

		const manualKnowledge = buildEvidenceGraph({
			jobs: [applied],
			knowledge: [knowledge({ status: 'none', validation: 'manual_review' })],
		});
		const knowledgeNode = manualKnowledge.nodes.find(node => node.kind === 'knowledge');
		assert.strictEqual(knowledgeNode?.status, 'manual_review');
		assert.strictEqual(knowledgeNode?.approvalRequired, true);
	});

	test('bounds jobs, rollouts, knowledge, nodes, and edges', () => {
		const jobs = Array.from({ length: 25 }, (_, index) => makeApplied(`job-${index}`, `ci-${index}`));
		const rollouts = Array.from({ length: 25 }, (_, index) => rollout({ runId: `run-${index}`, jobId: undefined, findingId: undefined }));
		const knowledgeItems = Array.from({ length: 25 }, (_, index) => knowledge({ id: `rec-${index}` }));
		const plan = buildEvidenceGraph({ jobs, rollouts, knowledge: knowledgeItems });
		assert.strictEqual(plan.metrics.remediations, 20);
		assert.strictEqual(plan.metrics.rollouts, 20);
		assert.strictEqual(plan.metrics.knowledge, 20);
		assert.ok(plan.metrics.nodes <= 100);

		const manyJobs = Array.from({ length: 20 }, (_, index) => makeApplied(`job-${index}`, `ci-${index}`));
		const manyKnowledge = Array.from({ length: 20 }, (_, index) => knowledge({
			id: `rec-${index}`,
			patternId: undefined,
			findingIds: manyJobs.map(job => job.finding.id),
			jobIds: manyJobs.map(job => job.id),
		}));
		const bounded = buildEvidenceGraph({ jobs: manyJobs, knowledge: manyKnowledge });
		assert.strictEqual(bounded.metrics.nodes, 80);
		assert.strictEqual(bounded.metrics.edges, 200);
		assert.ok(bounded.metrics.omittedEdges > 0);
	});

	test('returns a partial empty graph and stable edge identifiers', () => {
		const empty = buildEvidenceGraph();
		assert.strictEqual(empty.status, 'partial');
		assert.deepStrictEqual(empty.nodes, []);
		assert.deepStrictEqual(empty.edges, []);
		assert.strictEqual(empty.requiresApproval, false);
		assert.strictEqual(empty.approval.providerCalls, false);

		const applied = makeApplied('job-1', 'ci-one');
		const first = buildEvidenceGraph({ jobs: [applied], rollouts: [rollout()] });
		const second = buildEvidenceGraph({ jobs: [applied], rollouts: [rollout()] });
		assert.deepStrictEqual(first.edges, second.edges);
		assert.ok(first.edges.every(edge => /^edge-[a-f0-9]{8}$/.test(edge.id)));
	});
});
