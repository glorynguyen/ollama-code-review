import { AGENT_JOB_MAX_ATTEMPTS, type AgentJob, type AgentJobStatus } from './agentJobs';

export const CI_REMEDIATION_FEEDBACK_MAX_ATTEMPTS = AGENT_JOB_MAX_ATTEMPTS;

export type CiRemediationFailureStage = 'generate' | 'pre_apply_verification' | 'approval' | 'apply' | 'post_apply_verification' | 'runtime';

export type CiRemediationFeedbackRecommendation = 'retry_with_approval' | 'manual_review' | 'none';

export interface CiRemediationFeedbackItem {
	findingId: string;
	jobIds: string[];
	attempts: number;
	latestJobId: string;
	latestStatus: AgentJobStatus;
	retryOf?: string;
	attempt?: number;
	failureStage?: CiRemediationFailureStage;
	recommendation: CiRemediationFeedbackRecommendation;
	recovered: boolean;
}

export interface CiRemediationFeedback {
	findings: CiRemediationFeedbackItem[];
	totalFindings: number;
	retryRecommended: number;
	manualReview: number;
	failedFindings: number;
	recoveredFindings: number;
	recoveryRate: number;
}

const UNSUCCESSFUL_STATUSES = new Set<AgentJobStatus>([
	'no_fix',
	'verification_failed',
	'post_apply_verification_failed',
	'verification_unavailable',
	'approval_denied',
	'apply_unavailable',
	'error',
]);

export function isCiRemediationUnsuccessfulStatus(status: AgentJobStatus): boolean {
	return UNSUCCESSFUL_STATUSES.has(status);
}

export function buildCiRemediationFeedback(jobs: readonly AgentJob[]): CiRemediationFeedback {
	const groups = new Map<string, Array<{ job: AgentJob; index: number }>>();
	jobs.forEach((job, index) => {
		if (job.testFirst || !job.finding.id.startsWith('ci-')) {
			return;
		}
		const group = groups.get(job.finding.id) ?? [];
		group.push({ job, index });
		groups.set(job.finding.id, group);
	});

	let failedFindings = 0;
	const findings = [...groups.entries()].map(([findingId, entries]) => {
		const ordered = entries
			.sort((left, right) => left.job.createdAt.localeCompare(right.job.createdAt)
				|| left.job.updatedAt.localeCompare(right.job.updatedAt)
				|| left.index - right.index)
			.map(entry => entry.job);
		const latest = ordered[ordered.length - 1];
		const hasFailure = ordered.some(job => isCiRemediationUnsuccessfulStatus(job.status));
		if (hasFailure) {
			failedFindings += 1;
		}
		const failureStage = getCiRemediationFailureStage(latest);
		return {
			findingId,
			jobIds: ordered.map(job => job.id),
			attempts: ordered.length,
			latestJobId: latest.id,
			latestStatus: latest.status,
			...(latest.retryOf ? { retryOf: latest.retryOf } : {}),
			...(latest.attempt !== undefined ? { attempt: latest.attempt } : {}),
			...(failureStage ? { failureStage } : {}),
			recommendation: getRecommendation(latest, ordered.length),
			recovered: latest.status === 'applied' && ordered.slice(0, -1).some(job => isCiRemediationUnsuccessfulStatus(job.status)),
		};
	}).sort((left, right) => left.findingId.localeCompare(right.findingId));
	const recoveredFindings = findings.filter(item => item.recovered).length;
	return {
		findings,
		totalFindings: findings.length,
		retryRecommended: findings.filter(item => item.recommendation === 'retry_with_approval').length,
		manualReview: findings.filter(item => item.recommendation === 'manual_review').length,
		failedFindings,
		recoveredFindings,
		recoveryRate: failedFindings === 0 ? 0 : recoveredFindings / failedFindings,
	};
}

export function getCiRemediationFailureStage(job: AgentJob): CiRemediationFailureStage | undefined {
	if (job.status === 'error') {
		const failedStep = [...job.steps].reverse().find(step => step.status === 'failed');
		if (failedStep) {
			return failureStageForStep(failedStep.stage);
		}
		return 'runtime';
	}
	switch (job.status) {
		case 'no_fix':
			return 'generate';
		case 'verification_failed':
		case 'verification_unavailable':
			return 'pre_apply_verification';
		case 'post_apply_verification_failed':
			return 'post_apply_verification';
		case 'approval_denied':
			return 'approval';
		case 'apply_unavailable':
			return 'apply';
		default:
			return undefined;
	}
}

function failureStageForStep(stage: 'generate' | 'verify' | 'approval' | 'apply' | 'post_apply_verify'): CiRemediationFailureStage {
	switch (stage) {
		case 'generate':
			return 'generate';
		case 'verify':
			return 'pre_apply_verification';
		case 'approval':
			return 'approval';
		case 'apply':
			return 'apply';
		case 'post_apply_verify':
			return 'post_apply_verification';
	}
}

function getRecommendation(job: AgentJob, attempts: number): CiRemediationFeedbackRecommendation {
	if (job.status === 'verification_failed') {
		return attempts < CI_REMEDIATION_FEEDBACK_MAX_ATTEMPTS ? 'retry_with_approval' : 'manual_review';
	}
	if (['no_fix', 'verification_unavailable', 'approval_denied', 'post_apply_verification_failed', 'apply_unavailable', 'error'].includes(job.status)) {
		return 'manual_review';
	}
	return 'none';
}
