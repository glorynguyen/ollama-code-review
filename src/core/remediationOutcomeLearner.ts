import { AGENT_JOB_MAX_ATTEMPTS, type AgentJob, type AgentJobStatus } from './agentJobs';
import {
	getCiRemediationFailureStage,
	isCiRemediationUnsuccessfulStatus,
	type CiRemediationFailureStage,
} from './ciRemediationFeedback';
import {
	buildRemediationWorkflowOrchestration,
	REMEDIATION_WORKFLOW_MAX_JOBS,
	type RemediationWorkflowFinding,
} from './remediationWorkflowOrchestrator';

export const REMEDIATION_OUTCOME_MAX_JOBS = REMEDIATION_WORKFLOW_MAX_JOBS;
export const REMEDIATION_OUTCOME_MAX_FINDINGS = 20;
export const REMEDIATION_OUTCOME_MAX_PATTERNS = 10;
export const REMEDIATION_OUTCOME_MIN_SAMPLES = 2;
export const REMEDIATION_OUTCOME_RECOVERY_THRESHOLD = 0.5;

export type RemediationOutcomeRecommendation = 'retry_with_approval' | 'test_first_with_approval' | 'manual_review' | 'monitor';
export type RemediationOutcomeStatus = 'approval_required' | 'manual_review' | 'monitor' | 'none';
export type RemediationOutcomeFindingStatus = 'recovered' | 'failed' | 'applied' | 'pending' | 'approval_required' | 'cancelled' | 'incomplete';
export type RemediationOutcomeTool = 'retry_agent_job' | 'create_test_first_job';

export interface RemediationOutcomeTestFirstEvidence {
	attempted: boolean;
	redReproduced: boolean;
	greenPassed: boolean;
	complete: boolean;
}

export interface RemediationOutcomeVerificationMetrics {
	preApplyPassed: number;
	preApplyFailed: number;
	postApplyPassed: number;
	postApplyFailed: number;
}

export interface RemediationOutcomeFinding {
	findingId: string;
	jobIds: string[];
	latestJobId: string;
	latestStatus: AgentJobStatus;
	attempts: number;
	failureStage?: CiRemediationFailureStage;
	outcome: RemediationOutcomeFindingStatus;
	testFirst: RemediationOutcomeTestFirstEvidence;
	verification: RemediationOutcomeVerificationMetrics;
	recovered: boolean;
	recommendation: RemediationOutcomeRecommendation;
	requiresApproval: boolean;
	reason: string;
	recommendedTool?: RemediationOutcomeTool;
}

export interface RemediationOutcomeAction {
	findingId: string;
	jobId: string;
	recommendation: RemediationOutcomeRecommendation;
	failureStage?: CiRemediationFailureStage;
	recommendedTool?: RemediationOutcomeTool;
	reason: string;
}

export interface RemediationOutcomePattern {
	failureStage: CiRemediationFailureStage;
	findingIds: string[];
	jobIds: string[];
	outcomes: number;
	recovered: number;
	recoveryRate: number;
	recommendation: RemediationOutcomeRecommendation;
	reason: string;
}

export interface RemediationOutcomeMetrics {
	totalFindings: number;
	totalJobs: number;
	failedFindings: number;
	recoveredFindings: number;
	recoveryRate: number;
	retryRecommended: number;
	testFirstRecommended: number;
	manualReview: number;
	monitor: number;
	postApplyVerificationPassed: number;
	postApplyVerificationFailed: number;
	testFirstEvidenceComplete: number;
	testFirstEvidenceIncomplete: number;
}

export interface RemediationOutcomeLearnerPlan {
	status: RemediationOutcomeStatus;
	requiresApproval: boolean;
	dryRun: true;
	findings: RemediationOutcomeFinding[];
	actions: RemediationOutcomeAction[];
	patterns: RemediationOutcomePattern[];
	metrics: RemediationOutcomeMetrics;
	omittedJobs: number;
	omittedPatterns: number;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		retry: false;
		testFirst: false;
		apply: false;
		verificationExecution: false;
		configurationChanges: false;
		pushOrDeploy: false;
	};
}

export interface RemediationOutcomeLearningInput {
	jobs: readonly AgentJob[];
}

interface Observation {
	finding: RemediationWorkflowFinding;
	jobs: AgentJob[];
	latest: AgentJob;
	outcome: RemediationOutcomeFindingStatus;
	failureStage?: CiRemediationFailureStage;
	failedOutcomes: number;
	testFirst: RemediationOutcomeTestFirstEvidence;
	retryEligible: boolean;
	testFirstCandidate: boolean;
	recommendation: RemediationOutcomeRecommendation;
	reason: string;
}

export function buildRemediationOutcomeLearning(input: RemediationOutcomeLearningInput): RemediationOutcomeLearnerPlan {
	const rawJobCount = Array.isArray(input.jobs) ? input.jobs.length : 0;
	const jobs = [...input.jobs]
		.filter(job => job.testFirst !== undefined || job.finding.id.startsWith('ci-'))
		.sort(compareJobs)
		.slice(-REMEDIATION_OUTCOME_MAX_JOBS);
	const omittedJobs = Math.max(0, rawJobCount - jobs.length);
	const workflow = buildRemediationWorkflowOrchestration({ jobs });
	const jobsById = new Map(jobs.map(job => [job.id, job]));
	const observations: Observation[] = workflow.findings.map((finding): Observation => {
		const findingJobs = finding.jobIds
			.map(id => jobsById.get(id))
			.filter((job): job is AgentJob => job !== undefined);
		const latest = jobsById.get(finding.latestJobId) ?? findingJobs[findingJobs.length - 1];
		if (!latest) {
			throw new Error('Remediation outcome history is incomplete.');
		}
		const failedJobs = findingJobs.filter(job => isCiRemediationUnsuccessfulStatus(job.status));
		const failureStage = [...failedJobs].reverse().map(getCiRemediationFailureStage).find(stage => stage !== undefined)
			?? getCiRemediationFailureStage(latest);
		const testFirst = getTestFirstEvidence(findingJobs);
		const outcome = getFindingOutcome(latest, findingJobs);
		const retryEligible = isRetryEligible(findingJobs, latest, finding.testFirst);
		return {
			finding,
			jobs: findingJobs,
			latest,
			outcome,
			...(failureStage ? { failureStage } : {}),
			failedOutcomes: failedJobs.length,
			testFirst,
			retryEligible,
			testFirstCandidate: false,
			recommendation: 'monitor',
			reason: '',
		};
	}).sort((left, right) => left.finding.findingId.localeCompare(right.finding.findingId));

	const stageStats = new Map<CiRemediationFailureStage, { count: number; recovered: number }>();
	for (const observation of observations) {
		if (observation.failureStage && observation.failedOutcomes > 0 && !observation.testFirst.attempted) {
			const stats = stageStats.get(observation.failureStage);
			stageStats.set(observation.failureStage, {
				count: (stats?.count ?? 0) + 1,
				recovered: (stats?.recovered ?? 0) + (observation.outcome === 'recovered' ? 1 : 0),
			});
		}
	}
	for (const observation of observations) {
		const hasRetryBudget = observation.finding.attempts < AGENT_JOB_MAX_ATTEMPTS
			&& (observation.latest.attempt ?? 1) < AGENT_JOB_MAX_ATTEMPTS;
		const stats = observation.failureStage ? stageStats.get(observation.failureStage) : undefined;
		const hasLowRecovery = stats !== undefined && stats.recovered / stats.count < REMEDIATION_OUTCOME_RECOVERY_THRESHOLD;
		observation.testFirstCandidate = hasRetryBudget
			&& hasLowRecovery
			&& !observation.testFirst.attempted
			&& !observation.retryEligible
			&& (observation.latest.status === 'no_fix' || observation.latest.status === 'verification_failed')
			&& (observation.failureStage === 'generate' || observation.failureStage === 'pre_apply_verification')
			&& (observation.failedOutcomes >= REMEDIATION_OUTCOME_MIN_SAMPLES
				|| (stats?.count ?? 0) >= REMEDIATION_OUTCOME_MIN_SAMPLES);
		const decision = getRecommendation(observation);
		observation.recommendation = decision.recommendation;
		observation.reason = decision.reason;
	}

	const findings = observations.slice(0, REMEDIATION_OUTCOME_MAX_FINDINGS).map(toFinding);
	const actions = observations
		.filter(observation => observation.recommendation !== 'monitor')
		.slice(0, REMEDIATION_OUTCOME_MAX_FINDINGS)
		.map(toAction);
	const patternResult = buildPatterns(observations);
	const metrics = buildMetrics(jobs, observations);
	const hasManualReview = observations.some(observation => observation.recommendation === 'manual_review')
		|| patternResult.patterns.some(pattern => pattern.recommendation === 'manual_review');
	const hasApproval = observations.some(observation => observation.recommendation === 'retry_with_approval'
		|| observation.recommendation === 'test_first_with_approval')
		|| patternResult.patterns.some(pattern => pattern.recommendation === 'retry_with_approval'
			|| pattern.recommendation === 'test_first_with_approval');
	const hasPending = observations.some(observation => observation.outcome === 'pending' || observation.outcome === 'approval_required');
	const status: RemediationOutcomeStatus = hasManualReview
		? 'manual_review'
		: hasApproval ? 'approval_required' : hasPending || observations.length > 0 ? 'monitor' : 'none';
	const requiresApproval = status === 'approval_required' || status === 'manual_review';
	return {
		status,
		requiresApproval,
		dryRun: true,
		findings,
		actions,
		patterns: patternResult.patterns,
		metrics,
		omittedJobs,
		omittedPatterns: patternResult.omitted,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			testFirst: false,
			apply: false,
			verificationExecution: false,
			configurationChanges: false,
			pushOrDeploy: false,
		},
	};
}

export function formatRemediationOutcomeLearningSummary(plan: RemediationOutcomeLearnerPlan): string {
	const lines = [
		'## Agentic Remediation Outcome Learner',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate outcomes',
		'',
		`- Findings: ${plan.metrics.totalFindings} | Jobs: ${plan.metrics.totalJobs} | Failed findings: ${plan.metrics.failedFindings} | Recovered: ${plan.metrics.recoveredFindings} (${formatPercentage(plan.metrics.recoveryRate)})`,
		`- Retry with approval: ${plan.metrics.retryRecommended} | Test-first with approval: ${plan.metrics.testFirstRecommended} | Manual review: ${plan.metrics.manualReview} | Monitor: ${plan.metrics.monitor}`,
		`- Post-apply verification: ${plan.metrics.postApplyVerificationPassed} passed | ${plan.metrics.postApplyVerificationFailed} failed | Test-first evidence: ${plan.metrics.testFirstEvidenceComplete} complete | ${plan.metrics.testFirstEvidenceIncomplete} incomplete`,
	];
	if (plan.omittedJobs > 0 || plan.omittedPatterns > 0) {
		lines.push(`- Bounded output omitted ${plan.omittedJobs} jobs and ${plan.omittedPatterns} insufficient-evidence patterns.`);
	}
	if (plan.findings.length > 0) {
		lines.push('', '### Finding outcomes', '');
		for (const finding of plan.findings) {
			lines.push(`- **${escapeText(finding.findingId)}** (${escapeText(finding.latestJobId)}): \`${finding.outcome}\` → \`${finding.recommendation}\`${finding.failureStage ? ` | ${escapeText(finding.failureStage)}` : ''}`);
		}
	}
	if (plan.patterns.length > 0) {
		lines.push('', '### Learned patterns', '');
		for (const pattern of plan.patterns) {
			lines.push(`- **${escapeText(pattern.failureStage)}**: ${pattern.outcomes} outcomes | recovery ${formatPercentage(pattern.recoveryRate)} | \`${pattern.recommendation}\``);
		}
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Test-first job creation: no',
		'- Apply: no',
		'- Verification execution: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only outcome learning: no remediation action was executed. Retry and test-first recommendations require their existing separate explicit approval flows.',
	);
	return lines.join('\n');
}

function getRecommendation(observation: Observation): { recommendation: RemediationOutcomeRecommendation; reason: string } {
	if (observation.outcome === 'pending') {
		return { recommendation: 'monitor', reason: 'The latest remediation is still active; monitor without starting another job.' };
	}
	if (observation.outcome === 'approval_required') {
		return { recommendation: 'manual_review', reason: 'The latest job is waiting for the existing explicit approval flow.' };
	}
	if (observation.outcome === 'cancelled') {
		return { recommendation: 'manual_review', reason: 'The latest job was cancelled; manual review is required before another attempt.' };
	}
	if (observation.outcome === 'recovered' || observation.outcome === 'applied') {
		return { recommendation: 'monitor', reason: 'The latest remediation has the required verification evidence.' };
	}
	if (observation.retryEligible) {
		return { recommendation: 'retry_with_approval', reason: 'The latest CI pre-apply verification failure is eligible for one bounded retry with approval.' };
	}
	if (observation.testFirst.attempted) {
		return { recommendation: 'manual_review', reason: 'Test-first outcomes require manual review; ordinary CI retry is not applicable.' };
	}
	if (observation.testFirstCandidate) {
		return { recommendation: 'test_first_with_approval', reason: 'Repeated generate or pre-apply verification outcomes support an approval-gated test-first recommendation.' };
	}
	return { recommendation: 'manual_review', reason: 'The outcome does not meet the bounded retry or test-first evidence gates.' };
}

function toFinding(observation: Observation): RemediationOutcomeFinding {
	return {
		findingId: observation.finding.findingId,
		jobIds: [...observation.finding.jobIds],
		latestJobId: observation.finding.latestJobId,
		latestStatus: observation.finding.latestStatus,
		attempts: observation.finding.attempts,
		...(observation.failureStage ? { failureStage: observation.failureStage } : {}),
		outcome: observation.outcome,
		testFirst: { ...observation.testFirst },
		verification: getVerificationMetrics(observation.jobs),
		recovered: observation.outcome === 'recovered',
		recommendation: observation.recommendation,
		requiresApproval: observation.recommendation !== 'monitor',
		reason: observation.reason,
		...(observation.recommendation === 'retry_with_approval' ? { recommendedTool: 'retry_agent_job' as const } : {}),
		...(observation.recommendation === 'test_first_with_approval' ? { recommendedTool: 'create_test_first_job' as const } : {}),
	};
}

function toAction(observation: Observation): RemediationOutcomeAction {
	return {
		findingId: observation.finding.findingId,
		jobId: observation.finding.latestJobId,
		recommendation: observation.recommendation,
		...(observation.failureStage ? { failureStage: observation.failureStage } : {}),
		...(observation.recommendation === 'retry_with_approval' ? { recommendedTool: 'retry_agent_job' as const } : {}),
		...(observation.recommendation === 'test_first_with_approval' ? { recommendedTool: 'create_test_first_job' as const } : {}),
		reason: observation.reason,
	};
}

function buildPatterns(observations: readonly Observation[]): { patterns: RemediationOutcomePattern[]; omitted: number } {
	const groups = new Map<CiRemediationFailureStage, Observation[]>();
	for (const observation of observations) {
		if (!observation.failureStage || observation.failedOutcomes === 0) {
			continue;
		}
		const group = groups.get(observation.failureStage) ?? [];
		group.push(observation);
		groups.set(observation.failureStage, group);
	}
	const supported: Array<{ stage: CiRemediationFailureStage; observations: Observation[] }> = [];
	let omitted = 0;
	for (const [stage, group] of groups) {
		if (group.length < REMEDIATION_OUTCOME_MIN_SAMPLES) {
			omitted += 1;
		} else {
			supported.push({ stage, observations: group });
		}
	}
	const patterns = supported.map(group => {
		const recovered = group.observations.filter(observation => observation.outcome === 'recovered').length;
		const recoveryRate = recovered / group.observations.length;
		const hasRetry = group.observations.some(observation => observation.retryEligible);
		const hasTestFirst = group.observations.some(observation => observation.testFirstCandidate);
		let recommendation: RemediationOutcomeRecommendation;
		let reason: string;
		if (recoveryRate >= REMEDIATION_OUTCOME_RECOVERY_THRESHOLD) {
			recommendation = 'monitor';
			reason = 'The failure-stage pattern meets the minimum recovery rate; continue monitoring.';
		} else if (group.stage === 'pre_apply_verification' && hasRetry) {
			recommendation = 'retry_with_approval';
			reason = 'The pattern has eligible bounded CI retries and low recovery.';
		} else if ((group.stage === 'generate' || group.stage === 'pre_apply_verification') && hasTestFirst) {
			recommendation = 'test_first_with_approval';
			reason = 'Repeated generate or pre-apply outcomes with low recovery support test-first learning.';
		} else {
			recommendation = 'manual_review';
			reason = 'The failure-stage pattern requires manual review before another remediation strategy.';
		}
		return {
			failureStage: group.stage,
			findingIds: group.observations.map(observation => observation.finding.findingId),
			jobIds: group.observations.map(observation => observation.finding.latestJobId),
			outcomes: group.observations.length,
			recovered,
			recoveryRate,
			recommendation,
			reason,
		};
	}).sort((left, right) => right.outcomes - left.outcomes || left.recoveryRate - right.recoveryRate || left.failureStage.localeCompare(right.failureStage))
		.slice(0, REMEDIATION_OUTCOME_MAX_PATTERNS);
	return { patterns, omitted };
}

function buildMetrics(jobs: readonly AgentJob[], observations: readonly Observation[]): RemediationOutcomeMetrics {
	const failedFindings = observations.filter(observation => observation.failedOutcomes > 0).length;
	const recoveredFindings = observations.filter(observation => observation.outcome === 'recovered').length;
	return {
		totalFindings: observations.length,
		totalJobs: jobs.length,
		failedFindings,
		recoveredFindings,
		recoveryRate: failedFindings === 0 ? 0 : recoveredFindings / failedFindings,
		retryRecommended: observations.filter(observation => observation.recommendation === 'retry_with_approval').length,
		testFirstRecommended: observations.filter(observation => observation.recommendation === 'test_first_with_approval').length,
		manualReview: observations.filter(observation => observation.recommendation === 'manual_review').length,
		monitor: observations.filter(observation => observation.recommendation === 'monitor').length,
		postApplyVerificationPassed: jobs.filter(job => job.postApplyVerification?.ran === true && job.postApplyVerification.passed).length,
		postApplyVerificationFailed: jobs.filter(job => job.postApplyVerification?.ran === true && !job.postApplyVerification.passed).length,
		testFirstEvidenceComplete: observations.filter(observation => observation.testFirst.complete).length,
		testFirstEvidenceIncomplete: observations.filter(observation => observation.testFirst.attempted && !observation.testFirst.complete).length,
	};
}

function getVerificationMetrics(jobs: readonly AgentJob[]): RemediationOutcomeVerificationMetrics {
	return {
		preApplyPassed: jobs.filter(job => job.verification?.ran === true && job.verification.passed).length,
		preApplyFailed: jobs.filter(job => job.verification?.ran === true && !job.verification.passed).length,
		postApplyPassed: jobs.filter(job => job.postApplyVerification?.ran === true && job.postApplyVerification.passed).length,
		postApplyFailed: jobs.filter(job => job.postApplyVerification?.ran === true && !job.postApplyVerification.passed).length,
	};
}

function getTestFirstEvidence(jobs: readonly AgentJob[]): RemediationOutcomeTestFirstEvidence {
	const job = [...jobs].reverse().find(candidate => candidate.testFirst !== undefined);
	const evidence = job?.testFirst;
	const redReproduced = evidence?.preFix.ran === true && evidence.preFix.passed === false;
	const greenPassed = evidence?.postFix?.ran === true && evidence.postFix.passed === true;
	return {
		attempted: evidence !== undefined,
		redReproduced,
		greenPassed,
		complete: redReproduced && greenPassed,
	};
}

function getFindingOutcome(latest: AgentJob, jobs: readonly AgentJob[]): RemediationOutcomeFindingStatus {
	if (latest.status === 'queued' || latest.status === 'running') {
		return 'pending';
	}
	if (latest.status === 'approval_required') {
		return 'approval_required';
	}
	if (latest.status === 'cancelled') {
		return 'cancelled';
	}
	if (isCiRemediationUnsuccessfulStatus(latest.status)
		|| (latest.verification?.ran === true && !latest.verification.passed)
		|| (latest.postApplyVerification?.ran === true && !latest.postApplyVerification.passed)) {
		return 'failed';
	}
	if (latest.status === 'applied' && hasRequiredVerification(latest)) {
		return jobs.some(job => isCiRemediationUnsuccessfulStatus(job.status)) ? 'recovered' : 'applied';
	}
	return 'incomplete';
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

function isRetryEligible(jobs: readonly AgentJob[], latest: AgentJob, testFirst: boolean): boolean {
	if (testFirst || !latest.finding.id.startsWith('ci-') || latest.status !== 'verification_failed'
		|| jobs.length >= AGENT_JOB_MAX_ATTEMPTS || (latest.attempt ?? 1) >= AGENT_JOB_MAX_ATTEMPTS) {
		return false;
	}
	if (jobs.some(job => job.id !== latest.id && isActiveStatus(job.status))) {
		return false;
	}
	return !jobs.some(job => job.retryOf === latest.id);
}

function isActiveStatus(status: AgentJobStatus): boolean {
	return status === 'queued' || status === 'running' || status === 'approval_required';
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
