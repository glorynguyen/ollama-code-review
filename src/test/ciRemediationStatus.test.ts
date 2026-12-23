import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopVerificationResult } from '../core/agentLoop';
import {
	buildCiRemediationStatus,
	formatCiRemediationSummary,
} from '../core/ciRemediationStatus';
import { getCiRemediationStatus } from '../agent/ciRemediation';

function makeJob(
	id: string,
	status: AgentJobStatus,
	verification?: AgentLoopVerificationResult,
	postApplyVerification?: AgentLoopVerificationResult,
): AgentJob {
	return {
		id,
		finding: { id: `ci-finding-${id}`, message: 'CI failure', file: 'src/db.ts', line: 2 },
		status,
		verification,
		postApplyVerification,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}

suite('CI Remediation Status Test Suite', () => {
	test('aggregates job, approval, verification, and failure counts', () => {
		const status = buildCiRemediationStatus([
			makeJob('job-1', 'applied', { ran: true, passed: true, summary: 'passed' }),
			makeJob('job-2', 'approval_required', { ran: true, passed: true, summary: 'passed' }),
			makeJob('job-3', 'verification_failed', { ran: true, passed: false, summary: 'failed' }),
			makeJob('job-4', 'running'),
		]);
		assert.strictEqual(status.state, 'failed');
		assert.strictEqual(status.totalJobs, 4);
		assert.strictEqual(status.applied, 1);
		assert.strictEqual(status.approvalRequired, 1);
		assert.strictEqual(status.verificationPassed, 2);
		assert.strictEqual(status.verificationFailed, 1);
		assert.strictEqual(status.unsuccessful, 1);
		assert.strictEqual(status.pending, 1);
	});

	test('aggregates post-apply evidence and renders a failed post-apply job', () => {
		const status = buildCiRemediationStatus([
			makeJob(
				'job-1',
				'applied',
				{ ran: true, passed: true, summary: 'passed' },
				{ ran: true, passed: true, summary: 'post-apply passed' },
			),
			makeJob(
				'job-2',
				'post_apply_verification_failed',
				{ ran: true, passed: true, summary: 'passed' },
				{ ran: true, passed: false, summary: 'post-apply failed' },
			),
		]);
		assert.strictEqual(status.state, 'failed');
		assert.strictEqual(status.applied, 1);
		assert.strictEqual(status.unsuccessful, 1);
		assert.strictEqual(status.postApplyVerificationPassed, 1);
		assert.strictEqual(status.postApplyVerificationFailed, 1);
		const summary = formatCiRemediationSummary(status);
		assert.match(summary, /\*\*Post-apply verification:\*\* 1 passed \| 1 failed/);
		assert.match(summary, /\| Post-apply \|/);
		assert.match(summary, /post_apply_verification_failed \| passed \| failed/);
	});

	test('derives terminal, active, cancelled, and partial states', () => {
		assert.strictEqual(buildCiRemediationStatus([]).state, 'pending');
		assert.strictEqual(buildCiRemediationStatus([makeJob('job-1', 'running')]).state, 'running');
		assert.strictEqual(buildCiRemediationStatus([makeJob('job-1', 'approval_required')]).state, 'approval_required');
		assert.strictEqual(buildCiRemediationStatus([makeJob('job-1', 'applied')]).state, 'applied');
		assert.strictEqual(buildCiRemediationStatus([makeJob('job-1', 'cancelled')]).state, 'cancelled');
		assert.strictEqual(buildCiRemediationStatus([makeJob('job-1', 'error')]).state, 'failed');
		assert.strictEqual(buildCiRemediationStatus([
			makeJob('job-1', 'applied'),
			makeJob('job-2', 'cancelled'),
		]).state, 'partial');
	});

	test('loads unique jobs through the manager and renders an escaped summary', () => {
		const jobs = [makeJob('job-1', 'applied', { ran: true, passed: true, summary: 'passed' })];
		jobs[0].finding.file = 'src/a|b.ts';
		const manager = {
			getJob: (id: string): AgentJob => {
				const job = jobs.find(candidate => candidate.id === id);
				if (!job) {
					throw new Error(`Missing ${id}`);
				}
				return job;
			},
		} as unknown as AgentJobManager;
		const status = getCiRemediationStatus(manager, ['job-1']);
		const summary = formatCiRemediationSummary(status);
		assert.match(summary, /## CI Remediation/);
		assert.match(summary, /src\/a\\\|b\.ts:2/);
		assert.match(summary, /1 total/);
		assert.throws(() => getCiRemediationStatus(manager, ['job-1', 'job-1']), /unique/);
		assert.strictEqual(getCiRemediationStatus(manager, []).state, 'pending');
		jobs[0].finding.id = 'finding-regular';
		assert.throws(() => getCiRemediationStatus(manager, ['job-1']), /CI remediation jobs/);
	});
});
