import type { AgentJob } from './agentJobs';
import {
	buildCiRemediationFeedback,
	isCiRemediationUnsuccessfulStatus,
	type CiRemediationFeedback,
} from './ciRemediationFeedback';

export type CiRemediationState = 'pending' | 'running' | 'approval_required' | 'applied' | 'failed' | 'cancelled' | 'partial';

export interface CiRemediationStatus {
	state: CiRemediationState;
	totalJobs: number;
	applied: number;
	approvalRequired: number;
	verificationPassed: number;
	verificationFailed: number;
	postApplyVerificationPassed: number;
	postApplyVerificationFailed: number;
	unsuccessful: number;
	pending: number;
	jobs: AgentJob[];
	feedback: CiRemediationFeedback;
}

export function buildCiRemediationStatus(jobs: readonly AgentJob[], feedbackJobs: readonly AgentJob[] = jobs): CiRemediationStatus {
	const applied = jobs.filter(job => job.status === 'applied').length;
	const approvalRequired = jobs.filter(job => job.status === 'approval_required').length;
	const verificationPassed = jobs.filter(job => job.verification?.ran === true && job.verification.passed).length;
	const verificationFailed = jobs.filter(job => job.verification?.ran === true && !job.verification.passed).length;
	const postApplyVerificationPassed = jobs.filter(job => job.postApplyVerification?.ran === true && job.postApplyVerification.passed).length;
	const postApplyVerificationFailed = jobs.filter(job => job.postApplyVerification?.ran === true && !job.postApplyVerification.passed).length;
	const unsuccessful = jobs.filter(job => isCiRemediationUnsuccessfulStatus(job.status)).length;
	const pending = jobs.filter(job => job.status === 'queued' || job.status === 'running').length;
	const cancelled = jobs.filter(job => job.status === 'cancelled').length;
	let state: CiRemediationState = 'pending';
	if (jobs.length > 0 && applied === jobs.length) {
		state = 'applied';
	} else if (jobs.length > 0 && cancelled === jobs.length) {
		state = 'cancelled';
	} else if (unsuccessful > 0) {
		state = 'failed';
	} else if (approvalRequired > 0) {
		state = 'approval_required';
	} else if (pending > 0) {
		state = 'running';
	} else if (applied > 0) {
		state = 'partial';
	}
	return {
		state,
		totalJobs: jobs.length,
		applied,
		approvalRequired,
		verificationPassed,
		verificationFailed,
		postApplyVerificationPassed,
		postApplyVerificationFailed,
		unsuccessful,
		pending,
		jobs: [...jobs],
		feedback: buildCiRemediationFeedback(feedbackJobs),
	};
}

export function formatCiRemediationSummary(status: CiRemediationStatus): string {
	const rows = status.jobs.map(job => {
		const location = job.finding.file
			? `${job.finding.file}${job.finding.line === undefined ? '' : `:${job.finding.line}`}`
			: '—';
		const verification = job.verification?.ran
			? job.verification.passed ? 'passed' : 'failed'
			: 'not run';
		const postApplyVerification = job.postApplyVerification?.ran
			? job.postApplyVerification.passed ? 'passed' : 'failed'
			: 'not run';
		return `| ${escapeTable(job.id)} | ${escapeTable(location)} | ${job.status} | ${verification} | ${postApplyVerification} |`;
	});
	const feedbackRows = status.feedback.findings
		.filter(item => item.recommendation !== 'none')
		.map(item => `| ${escapeTable(item.findingId)} | ${item.attempts} | ${item.latestStatus} | ${item.failureStage ?? '—'} | ${escapeTable(item.retryOf ?? '—')} | ${item.recommendation} |`);
	return [
		'## CI Remediation',
		'',
		`**Status:** ${status.state}`,
		`**Jobs:** ${status.totalJobs} total | ${status.applied} applied | ${status.approvalRequired} awaiting approval | ${status.unsuccessful} unsuccessful`,
		`**Verification:** ${status.verificationPassed} passed | ${status.verificationFailed} failed`,
		`**Post-apply verification:** ${status.postApplyVerificationPassed} passed | ${status.postApplyVerificationFailed} failed`,
		`**Feedback:** ${status.feedback.totalFindings} findings | ${status.feedback.retryRecommended} retry with approval | ${status.feedback.manualReview} manual review`,
		`**Recovery:** ${status.feedback.recoveredFindings}/${status.feedback.failedFindings} previously failed findings applied later (${formatPercentage(status.feedback.recoveryRate)})`,
		'',
		'| Job | Finding | Status | Verification | Post-apply |',
		'|---|---|---|---|---|',
		...(rows.length > 0 ? rows : ['| — | — | — | — | — |']),
		...(feedbackRows.length > 0 ? [
			'',
			'### Feedback learning',
			'',
			'| Finding | Attempts | Latest status | Failure stage | Retry of | Recommendation |',
			'|---|---:|---|---|---|---|',
			...feedbackRows,
		] : []),
	].join('\n');
}

function formatPercentage(value: number): string {
	return `${Math.round(value * 100)}%`;
}

function escapeTable(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}
