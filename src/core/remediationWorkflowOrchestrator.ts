import type { AgentJob, AgentJobStatus } from './agentJobs';
import {
	buildCiRemediationFeedback,
	isCiRemediationUnsuccessfulStatus,
	type CiRemediationFailureStage,
	type CiRemediationFeedbackRecommendation,
} from './ciRemediationFeedback';
import {
	buildRegressionTriagePlan,
	REGRESSION_TRIAGE_MAX_JOBS,
	type RegressionTriagePriority,
	type RegressionTriageStatus,
	type RegressionTriageTrend,
} from './regressionTriage';

export const REMEDIATION_WORKFLOW_MAX_JOBS = REGRESSION_TRIAGE_MAX_JOBS;

export type RemediationWorkflowStageId = 'triage' | 'remediation' | 'verification' | 'rollout';
export type RemediationWorkflowStatus = 'approval_required' | 'manual_review' | 'pending' | 'cancelled' | 'none';
export type RemediationWorkflowStageStatus = RemediationWorkflowStatus | 'skipped';
export type RemediationWorkflowValidation = 'none' | 'manual_review';

export interface RemediationWorkflowPlanInput {
	jobs: readonly AgentJob[];
	trend?: RegressionTriageTrend;
	evaluateRollout?: boolean;
}

export interface RemediationWorkflowFinding {
	findingId: string;
	jobIds: string[];
	latestJobId: string;
	latestStatus: AgentJobStatus;
	attempts: number;
	testFirst: boolean;
	retryOf?: string;
	attempt?: number;
	failureStage?: CiRemediationFailureStage;
	recommendation: CiRemediationFeedbackRecommendation;
	recovered: boolean;
}

export interface RemediationWorkflowAction {
	findingId: string;
	jobId: string;
	recommendation: 'retry_with_approval' | 'manual_review';
	failureStage?: CiRemediationFailureStage;
	recommendedTool?: 'retry_agent_job';
}

export interface RemediationWorkflowMetrics {
	totalFindings: number;
	totalJobs: number;
	active: number;
	approvalRequired: number;
	cancelled: number;
	verificationPassed: number;
	verificationFailed: number;
	postApplyVerificationPassed: number;
	postApplyVerificationFailed: number;
	failedFindings: number;
	recoveredFindings: number;
	recoveryRate: number;
	retryRecommended: number;
	manualReview: number;
}

export interface RemediationWorkflowStage {
	id: RemediationWorkflowStageId;
	status: RemediationWorkflowStageStatus;
	requiresApproval: boolean;
	validation: RemediationWorkflowValidation;
	dependsOn: RemediationWorkflowStageId[];
	findingIds: string[];
	jobIds: string[];
	reason?: string;
}

export interface RemediationWorkflowOrchestratorPlan {
	status: RemediationWorkflowStatus;
	requiresApproval: boolean;
	dryRun: true;
	evaluateRollout: boolean;
	triage: {
		status: RegressionTriageStatus;
		priority: RegressionTriagePriority;
		trendRegression: boolean;
	};
	stages: RemediationWorkflowStage[];
	findings: RemediationWorkflowFinding[];
	actions: RemediationWorkflowAction[];
	metrics: RemediationWorkflowMetrics;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		retry: false;
		apply: false;
		verificationExecution: false;
		configurationChanges: false;
		pushOrDeploy: false;
	};
}

interface FindingEntry {
	finding: RemediationWorkflowFinding;
	jobs: AgentJob[];
	latest: AgentJob;
}

export function buildRemediationWorkflowOrchestration(
	input: RemediationWorkflowPlanInput,
): RemediationWorkflowOrchestratorPlan {
	const jobs = [...input.jobs]
		.filter(job => job.testFirst !== undefined || job.finding.id.startsWith('ci-'))
		.sort(compareJobs)
		.slice(-REMEDIATION_WORKFLOW_MAX_JOBS);
	const entries = buildFindingEntries(jobs);
	const testFirstFindingIds = new Set(entries.filter(entry => entry.finding.testFirst).map(entry => entry.finding.findingId));
	const triage = buildRegressionTriagePlan(jobs.filter(job => !job.testFirst
		&& job.finding.id.startsWith('ci-')
		&& !testFirstFindingIds.has(job.finding.id)), input.trend);
	const findings = entries.map(entry => entry.finding);
	const actions = buildActions(entries);
	const metrics = buildMetrics(jobs, entries);
	const findingIds = findings.map(finding => finding.findingId);
	const jobIds = jobs.map(job => job.id);
	const hasManualTriageAction = triage.actions.some(action => action.recommendation === 'manual_review');
	const hasRetryTriageAction = triage.actions.some(action => action.recommendation === 'retry_with_approval');
	const triageStatus: RemediationWorkflowStageStatus = hasManualTriageAction || triage.status === 'manual_review'
		? 'manual_review'
		: hasRetryTriageAction || triage.status === 'retry_with_approval'
			? 'approval_required'
			: 'none';
	const triageStage = makeStage('triage', [], triageStatus, findingIds, jobIds);
	const stages: RemediationWorkflowStage[] = [triageStage];

	let remediationStatus: RemediationWorkflowStageStatus;
	let remediationValidation: RemediationWorkflowValidation = 'none';
	let remediationReason: string | undefined;
	if (triageStatus === 'manual_review') {
		remediationStatus = 'skipped';
		remediationValidation = 'manual_review';
		remediationReason = 'Upstream triage requires manual review.';
	} else if (entries.length === 0) {
		remediationStatus = 'skipped';
		remediationReason = 'No CI or test-first job history is available.';
	} else {
		const latestJobs = entries.map(entry => entry.latest);
		if (entries.some(entry => entry.finding.recommendation === 'manual_review')) {
			remediationStatus = 'manual_review';
		} else if (latestJobs.some(job => job.status === 'cancelled')) {
			remediationStatus = 'cancelled';
			remediationReason = 'A remediation job was cancelled; downstream stages remain blocked.';
		} else if (triageStatus === 'approval_required' || latestJobs.some(job => job.status === 'approval_required')) {
			remediationStatus = 'approval_required';
			remediationReason = 'Remediation requires the existing explicit approval flow.';
		} else if (latestJobs.some(job => job.status === 'queued' || job.status === 'running')) {
			remediationStatus = 'pending';
			remediationReason = 'Remediation jobs are still running.';
		} else {
			remediationStatus = 'none';
		}
	}
	const remediationStage = makeStage(
		'remediation',
		['triage'],
		remediationStatus,
		findingIds,
		jobIds,
		remediationValidation,
		remediationReason,
	);
	stages.push(remediationStage);

	let verificationStatus: RemediationWorkflowStageStatus;
	let verificationValidation: RemediationWorkflowValidation = 'none';
	let verificationReason: string | undefined;
	if (remediationStatus === 'manual_review' || remediationValidation === 'manual_review') {
		verificationStatus = 'skipped';
		verificationValidation = 'manual_review';
		verificationReason = 'Remediation requires manual review.';
	} else if (remediationStatus !== 'none') {
		verificationStatus = 'skipped';
		verificationReason = `Remediation is ${remediationStatus}; verification remains blocked.`;
	} else if (entries.some(entry => hasVerificationFailure(entry.latest))) {
		verificationStatus = 'manual_review';
		verificationReason = 'Verification evidence requires manual review.';
	} else if (entries.length > 0 && entries.every(entry => hasRequiredVerification(entry.latest))) {
		verificationStatus = 'none';
	} else {
		verificationStatus = 'skipped';
		verificationReason = 'Verification evidence is not complete.';
	}
	const verificationStage = makeStage(
		'verification',
		['remediation'],
		verificationStatus,
		findingIds,
		jobIds,
		verificationValidation,
		verificationReason,
	);
	stages.push(verificationStage);

	let rolloutStatus: RemediationWorkflowStageStatus;
	let rolloutValidation: RemediationWorkflowValidation = 'none';
	let rolloutReason: string | undefined;
	if (verificationStatus === 'manual_review' || verificationValidation === 'manual_review') {
		rolloutStatus = 'skipped';
		rolloutValidation = 'manual_review';
		rolloutReason = 'Verification requires manual review.';
	} else if (verificationStatus !== 'none') {
		rolloutStatus = 'skipped';
		rolloutReason = 'Verification is not complete.';
	} else if (!input.evaluateRollout) {
		rolloutStatus = 'skipped';
		rolloutReason = 'Rollout evaluation was not requested.';
	} else if (!entries.some(entry => entry.latest.status === 'applied' && hasRequiredVerification(entry.latest))) {
		rolloutStatus = 'skipped';
		rolloutReason = 'No verified applied remediation is available for rollout evaluation.';
	} else {
		rolloutStatus = 'approval_required';
		rolloutReason = 'Verified remediation is ready for a separate approved rollout evaluation.';
	}
	const rolloutStage = makeStage(
		'rollout',
		['verification'],
		rolloutStatus,
		findingIds,
		jobIds,
		rolloutValidation,
		rolloutReason,
	);
	stages.push(rolloutStage);

	const hasManualStage = stages.some(stage => stage.status === 'manual_review' || stage.validation === 'manual_review');
	const hasCancelledStage = stages.some(stage => stage.status === 'cancelled');
	const hasApprovalStage = stages.some(stage => stage.status === 'approval_required');
	const hasPendingStage = stages.some(stage => stage.status === 'pending');
	const status: RemediationWorkflowStatus = hasManualStage
		? 'manual_review'
		: hasCancelledStage
			? 'cancelled'
			: hasApprovalStage
				? 'approval_required'
				: hasPendingStage ? 'pending' : 'none';
	const requiresApproval = status === 'approval_required' || status === 'manual_review';
	return {
		status,
		requiresApproval,
		dryRun: true,
		evaluateRollout: input.evaluateRollout === true,
		triage: {
			status: triage.status,
			priority: triage.priority,
			trendRegression: triage.trendRegression,
		},
		stages,
		findings,
		actions,
		metrics,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			apply: false,
			verificationExecution: false,
			configurationChanges: false,
			pushOrDeploy: false,
		},
	};
}

export function formatRemediationWorkflowOrchestrationSummary(plan: RemediationWorkflowOrchestratorPlan): string {
	const lines = [
		'## Agentic Remediation Workflow Orchestrator',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Rollout evaluation:** ${plan.evaluateRollout ? 'requested' : 'not requested'}`,
		'',
		'### Aggregate status',
		'',
		`- Findings: ${plan.metrics.totalFindings} | Jobs: ${plan.metrics.totalJobs} | Active: ${plan.metrics.active} | Approval required: ${plan.metrics.approvalRequired} | Cancelled: ${plan.metrics.cancelled}`,
		`- Verification: ${plan.metrics.verificationPassed} passed | ${plan.metrics.verificationFailed} failed | Post-apply: ${plan.metrics.postApplyVerificationPassed} passed | ${plan.metrics.postApplyVerificationFailed} failed`,
		`- Recovery: ${plan.metrics.recoveredFindings}/${plan.metrics.failedFindings} (${formatPercentage(plan.metrics.recoveryRate)}) | Retry with approval: ${plan.metrics.retryRecommended} | Manual review: ${plan.metrics.manualReview}`,
		'',
		'### Workflow',
		'',
	];
	for (const stage of plan.stages) {
		lines.push(`- \`${stage.id}\` (depends on ${stage.dependsOn.length > 0 ? stage.dependsOn.join(', ') : 'none'}): \`${stage.status}\` | Approval: ${stage.requiresApproval ? 'yes' : 'no'} | Validation: \`${stage.validation}\``);
		if (stage.reason) {
			lines.push(`  Reason: ${escapeText(stage.reason)}`);
		}
	}
	if (plan.actions.length > 0) {
		lines.push('', '### Recommended actions', '');
		for (const action of plan.actions) {
			const tool = action.recommendedTool ? ` Use \`${action.recommendedTool}\` only with explicit approval.` : '';
			lines.push(`- **${escapeText(action.findingId)}** (${escapeText(action.jobId)}): \`${action.recommendation}\`.${tool}`);
		}
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Apply: no',
		'- Verification execution: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only orchestration plan: no stage was executed. Job creation, retry, apply, verification, rollout, pushes, and deploys remain in separate explicit approval flows.',
	);
	return lines.join('\n');
}

function buildFindingEntries(jobs: readonly AgentJob[]): FindingEntry[] {
	const groups = new Map<string, Array<{ job: AgentJob; index: number }>>();
	jobs.forEach((job, index) => {
		const group = groups.get(job.finding.id) ?? [];
		group.push({ job, index });
		groups.set(job.finding.id, group);
	});
	const feedback = buildCiRemediationFeedback(jobs);
	const feedbackByFinding = new Map(feedback.findings.map(item => [item.findingId, item]));
	return [...groups.entries()]
		.map(([findingId, entries]) => {
			const ordered = entries
				.sort((left, right) => compareJobs(left.job, right.job) || left.index - right.index)
				.map(entry => entry.job);
			const latest = ordered[ordered.length - 1];
			const feedbackItem = feedbackByFinding.get(findingId);
			const testFirst = ordered.some(job => job.testFirst !== undefined);
			const recommendation: CiRemediationFeedbackRecommendation = testFirst
				? isCiRemediationUnsuccessfulStatus(latest.status) ? 'manual_review' : 'none'
				: feedbackItem?.recommendation ?? 'none';
			const failureStage = getFailureStage(latest);
			return {
				jobs: ordered,
				latest,
				finding: {
					findingId,
					jobIds: ordered.map(job => job.id),
					latestJobId: latest.id,
					latestStatus: latest.status,
					attempts: ordered.length,
					testFirst,
					...(latest.retryOf ? { retryOf: latest.retryOf } : {}),
					...(latest.attempt !== undefined ? { attempt: latest.attempt } : {}),
					...(failureStage ? { failureStage } : {}),
					recommendation,
					recovered: latest.status === 'applied' && ordered.slice(0, -1).some(job => isCiRemediationUnsuccessfulStatus(job.status)),
				},
			};
		})
		.sort((left, right) => left.finding.findingId.localeCompare(right.finding.findingId));
}

function buildActions(entries: readonly FindingEntry[]): RemediationWorkflowAction[] {
	const actions: RemediationWorkflowAction[] = [];
	for (const entry of entries) {
		const finding = entry.finding;
		if (finding.recommendation === 'none') {
			continue;
		}
		actions.push({
			findingId: finding.findingId,
			jobId: finding.latestJobId,
			recommendation: finding.recommendation,
			...(finding.failureStage ? { failureStage: finding.failureStage } : {}),
			...(finding.recommendation === 'retry_with_approval' && !finding.testFirst ? { recommendedTool: 'retry_agent_job' as const } : {}),
		});
	}
	return actions;
}

function buildMetrics(jobs: readonly AgentJob[], entries: readonly FindingEntry[]): RemediationWorkflowMetrics {
	const failedFindings = entries.filter(entry => entry.jobs.some(job => isCiRemediationUnsuccessfulStatus(job.status))).length;
	const recoveredFindings = entries.filter(entry => entry.finding.recovered).length;
	return {
		totalFindings: entries.length,
		totalJobs: jobs.length,
		active: jobs.filter(job => job.status === 'queued' || job.status === 'running').length,
		approvalRequired: jobs.filter(job => job.status === 'approval_required').length,
		cancelled: jobs.filter(job => job.status === 'cancelled').length,
		verificationPassed: jobs.filter(job => job.verification?.ran === true && job.verification.passed).length,
		verificationFailed: jobs.filter(job => job.verification?.ran === true && !job.verification.passed).length,
		postApplyVerificationPassed: jobs.filter(job => job.postApplyVerification?.ran === true && job.postApplyVerification.passed).length,
		postApplyVerificationFailed: jobs.filter(job => job.postApplyVerification?.ran === true && !job.postApplyVerification.passed).length,
		failedFindings,
		recoveredFindings,
		recoveryRate: failedFindings === 0 ? 0 : recoveredFindings / failedFindings,
		retryRecommended: entries.filter(entry => entry.finding.recommendation === 'retry_with_approval').length,
		manualReview: entries.filter(entry => entry.finding.recommendation === 'manual_review').length,
	};
}

function hasVerificationFailure(job: AgentJob): boolean {
	return isCiRemediationUnsuccessfulStatus(job.status)
		|| (job.verification?.ran === true && !job.verification.passed)
		|| (job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)
		|| (job.status === 'applied' && !hasRequiredVerification(job));
}

function hasRequiredVerification(job: AgentJob): boolean {
	if (job.status !== 'applied' || job.verification?.ran !== true || !job.verification.passed) {
		return false;
	}
	if (!job.testFirst) {
		return true;
	}
	return job.testFirst.preFix.ran === true
		&& job.testFirst.preFix.passed === false
		&& job.testFirst.postFix?.ran === true
		&& job.testFirst.postFix.passed === true;
}

function getFailureStage(job: AgentJob): CiRemediationFailureStage | undefined {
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

function makeStage(
	id: RemediationWorkflowStageId,
	dependsOn: RemediationWorkflowStageId[],
	status: RemediationWorkflowStageStatus,
	findingIds: string[],
	jobIds: string[],
	validation: RemediationWorkflowValidation = 'none',
	reason?: string,
): RemediationWorkflowStage {
	return {
		id,
		status,
		requiresApproval: status === 'approval_required' || status === 'manual_review',
		validation,
		dependsOn: [...dependsOn],
		findingIds: [...findingIds],
		jobIds: [...jobIds],
		...(reason ? { reason } : {}),
	};
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}

function formatPercentage(value: number): string {
	return `${Math.round(value * 100)}%`;
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
