import { AGENT_JOB_MAX_ATTEMPTS, type AgentJob, type AgentJobStatus } from './agentJobs';
import { isCiRemediationUnsuccessfulStatus } from './ciRemediationFeedback';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';
import {
	buildRemediationOutcomeLearning,
	type RemediationOutcomeFinding,
} from './remediationOutcomeLearner';
import {
	buildReviewRolloutEvaluation,
	type ReviewRolloutEvaluationPlan,
	type ReviewRolloutEvaluatorInput,
} from './reviewRolloutEvaluator';

export const SAFETY_GOVERNOR_MAX_JOBS = 20;
export const SAFETY_GOVERNOR_MAX_ACTIONS = 20;
export const SAFETY_GOVERNOR_MAX_DEPENDENCIES = 10;

export type SafetyActionType = 'retry' | 'test_first' | 'apply' | 'rollout';
export type SafetyDecision = 'allow_with_approval' | 'block' | 'manual_review';
export type SafetyValidation = 'explicit_approval' | 'benchmark' | 'manual_review' | 'none';

export interface SafetyActionRequest {
	id: string;
	type: SafetyActionType;
	jobId?: string;
	findingId?: string;
	dependsOn?: readonly string[];
	rollout?: ReviewRolloutEvaluatorInput;
	usage?: {
		runsCompleted?: number;
	};
}

export interface SafetyActionUsageMetrics {
	attempts?: number;
	maxAttempts?: number;
	applied?: number;
	maxApplied?: number;
	runsCompleted?: number;
	maxRuns?: number;
	canarySamples?: number;
	maxCanarySamples?: number;
}

export interface SafetyActionDecision {
	id: string;
	type: SafetyActionType;
	jobId?: string;
	findingId?: string;
	runId?: string;
	candidateId?: string;
	decision: SafetyDecision;
	requiresApproval: boolean;
	validation: SafetyValidation;
	reason: string;
	dependsOn: string[];
	usage: SafetyActionUsageMetrics;
}

export interface SafetyGovernorMetrics {
	totalActions: number;
	allowWithApproval: number;
	block: number;
	manualReview: number;
	retryAttempts: number;
	testFirstAttempts: number;
	applyRequests: number;
	rolloutRuns: number;
	canarySamples: number;
}

export interface SafetyGovernorPlan {
	status: 'approval_required' | 'manual_review' | 'blocked' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	actions: SafetyActionDecision[];
	metrics: SafetyGovernorMetrics;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		retry: false;
		testFirst: false;
		apply: false;
		rollout: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

export interface SafetyGovernorInput {
	jobs?: readonly AgentJob[];
	actions?: readonly SafetyActionRequest[];
}

interface Target {
	job: AgentJob;
	history: AgentJob[];
}

interface TargetResult {
	target?: Target;
	reason?: string;
}

const ACTION_TYPES = new Set<SafetyActionType>(['retry', 'test_first', 'apply', 'rollout']);
const JOB_STATUSES = new Set<AgentJobStatus>([
	'queued', 'running', 'applied', 'no_fix', 'verification_failed', 'post_apply_verification_failed',
	'verification_unavailable', 'approval_required', 'approval_denied', 'apply_unavailable', 'cancelled', 'error',
]);

export function buildSafetyGovernor(input: SafetyGovernorInput = {}): SafetyGovernorPlan {
	const jobs = normalizeJobs(input.jobs);
	const actions = normalizeActions(input.actions);
	const jobsById = new Map(jobs.map(job => [job.id, job]));
	const historyByFinding = new Map<string, AgentJob[]>();
	for (const job of jobs) {
		const history = historyByFinding.get(job.finding.id) ?? [];
		history.push(job);
		historyByFinding.set(job.finding.id, history);
	}
	const outcomePlan = buildRemediationOutcomeLearning({ jobs });
	const decisions = actions.map(action => evaluateAction(action, {
		jobsById,
		historyByFinding,
		outcomeFindings: outcomePlan.findings,
	}));
	const metrics = buildMetrics(decisions);
	const hasManualReview = decisions.some(item => item.decision === 'manual_review');
	const hasBlock = decisions.some(item => item.decision === 'block');
	const hasApproval = decisions.some(item => item.decision === 'allow_with_approval');
	const status = hasManualReview ? 'manual_review' : hasBlock ? 'blocked' : hasApproval ? 'approval_required' : 'none';
	const requiresApproval = decisions.some(item => item.requiresApproval);
	return {
		status,
		requiresApproval,
		dryRun: true,
		actions: decisions,
		metrics,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			testFirst: false,
			apply: false,
			rollout: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

export function formatSafetyGovernorSummary(plan: SafetyGovernorPlan): string {
	const lines = [
		'## Agentic Review Safety Governor',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate usage and decisions',
		'',
		`- Actions: ${plan.metrics.totalActions} | Allow with approval: ${plan.metrics.allowWithApproval} | Block: ${plan.metrics.block} | Manual review: ${plan.metrics.manualReview}`,
		`- Retry attempts: ${plan.metrics.retryAttempts} | Test-first attempts: ${plan.metrics.testFirstAttempts} | Apply requests: ${plan.metrics.applyRequests}`,
		`- Rollout runs: ${plan.metrics.rolloutRuns} | Canary samples: ${plan.metrics.canarySamples}`,
	];
	if (plan.actions.length > 0) {
		lines.push('', '### Action decisions', '');
		for (const action of plan.actions) {
			lines.push(`- **${escapeText(action.id)}** (\`${action.type}\`): \`${action.decision}\` | ${escapeText(action.reason)}`);
			lines.push(`  Target: ${formatTarget(action)} | Usage: ${formatUsage(action.usage)}`);
		}
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Test-first creation: no',
		'- Apply: no',
		'- Rollout: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only safety governance: no action was executed. allow_with_approval and manual_review decisions remain in separate explicit approval or manual-review flows.',
	);
	return lines.join('\n');
}

interface RolloutUsageMetrics extends SafetyActionUsageMetrics {
	runsCompleted: number;
	maxRuns: number;
	canarySamples: number;
	maxCanarySamples: number;
}

interface EvaluationContext {
	jobsById: Map<string, AgentJob>;
	historyByFinding: Map<string, AgentJob[]>;
	outcomeFindings: RemediationOutcomeFinding[];
}

function evaluateAction(action: SafetyActionRequest, context: EvaluationContext): SafetyActionDecision {
	if (action.type === 'rollout') {
		return evaluateRollout(action, context);
	}
	const targetResult = resolveTarget(action.jobId, action.findingId, context);
	if (!targetResult.target) {
		return makeDecision(action, undefined, 'manual_review', targetResult.reason ?? 'The target job is not available in bounded history.');
	}
	const dependencyIssue = getDependencyIssue(action.dependsOn ?? [], context.jobsById);
	if (dependencyIssue) {
		return makeDecision(action, targetResult.target, dependencyIssue.decision, dependencyIssue.reason);
	}
	if (action.type === 'retry') {
		return evaluateRetry(action, targetResult.target);
	}
	if (action.type === 'test_first') {
		return evaluateTestFirst(action, targetResult.target, context.outcomeFindings);
	}
	return evaluateApply(action, targetResult.target);
}

function evaluateRetry(action: SafetyActionRequest, target: Target): SafetyActionDecision {
	const { job, history } = target;
	if (job.status === 'cancelled') {
		return makeDecision(action, target, 'block', 'The target job was cancelled; retry remains blocked.');
	}
	if (isActiveStatus(job.status)) {
		return makeDecision(action, target, 'block', 'The target job is active or waiting for approval; retry remains blocked.');
	}
	if (history[history.length - 1]?.id !== job.id) {
		return makeDecision(action, target, 'block', 'Only the latest job in a finding history can be retried.');
	}
	if (job.testFirst || !job.finding.id.startsWith('ci-')) {
		return makeDecision(action, target, 'block', 'Only CI remediation jobs are eligible for ordinary retry.');
	}
	if (job.status !== 'verification_failed') {
		return makeDecision(action, target, isCiRemediationUnsuccessfulStatus(job.status) ? 'manual_review' : 'block', 'The latest job is not an eligible CI pre-apply verification failure.');
	}
	if (history.length >= AGENT_JOB_MAX_ATTEMPTS || (job.attempt ?? 1) >= AGENT_JOB_MAX_ATTEMPTS) {
		return makeDecision(action, target, 'block', `The retry budget of ${AGENT_JOB_MAX_ATTEMPTS} attempts is exhausted.`);
	}
	if (history.some(candidate => candidate.id !== job.id && isActiveStatus(candidate.status))) {
		return makeDecision(action, target, 'block', 'Another active job exists for this finding; retry remains blocked.');
	}
	if (history.some(candidate => candidate.retryOf === job.id)) {
		return makeDecision(action, target, 'block', 'A retry already exists for this job.');
	}
	return makeDecision(action, target, 'allow_with_approval', 'The latest CI pre-apply verification failure is eligible for one bounded retry through the existing explicit approval flow.');
}

function evaluateTestFirst(
	action: SafetyActionRequest,
	target: Target,
	outcomeFindings: readonly RemediationOutcomeFinding[],
): SafetyActionDecision {
	const { job, history } = target;
	if (job.status === 'cancelled') {
		return makeDecision(action, target, 'block', 'The target job was cancelled; test-first creation remains blocked.');
	}
	if (isActiveStatus(job.status)) {
		return makeDecision(action, target, 'block', 'The target job is active or waiting for approval; test-first creation remains blocked.');
	}
	if (history[history.length - 1]?.id !== job.id) {
		return makeDecision(action, target, 'block', 'Only the latest job in a finding history can receive a test-first recommendation.');
	}
	const outcome = outcomeFindings.find(item => item.latestJobId === job.id)
		?? outcomeFindings.find(item => item.findingId === job.finding.id);
	if (outcome?.testFirst.attempted) {
		if (!outcome.testFirst.complete) {
			return makeDecision(action, target, 'manual_review', 'Test-first evidence is incomplete or failed; manual review is required.');
		}
		return makeDecision(action, target, 'block', 'Test-first evidence is already complete; another test-first job is not needed.');
	}
	if (outcome?.recommendation === 'test_first_with_approval'
		&& history.length < AGENT_JOB_MAX_ATTEMPTS && (job.attempt ?? 1) < AGENT_JOB_MAX_ATTEMPTS) {
		return makeDecision(action, target, 'allow_with_approval', 'Repeated remediation outcomes support one bounded test-first job through the existing explicit approval flow.');
	}
	if (outcome?.recommendation === 'retry_with_approval') {
		return makeDecision(action, target, 'block', 'Ordinary CI retry is eligible; test-first creation is not the preferred action.');
	}
	if (outcome?.recommendation === 'manual_review') {
		return makeDecision(action, target, 'manual_review', outcome.reason);
	}
	if (outcome?.outcome === 'cancelled') {
		return makeDecision(action, target, 'block', 'The finding was cancelled; test-first creation remains blocked.');
	}
	return makeDecision(action, target, 'manual_review', 'The outcome does not meet the bounded test-first evidence gates.');
}

function evaluateApply(action: SafetyActionRequest, target: Target): SafetyActionDecision {
	const { job, history } = target;
	if (job.status === 'cancelled') {
		return makeDecision(action, target, 'block', 'The target job was cancelled; apply remains blocked.');
	}
	if (job.status !== 'approval_required') {
		return makeDecision(action, target, isCiRemediationUnsuccessfulStatus(job.status) ? 'manual_review' : 'block', 'Apply requires a job waiting for the existing explicit approval flow.');
	}
	if (job.approved === false) {
		return makeDecision(action, target, 'block', 'Approval was denied; apply remains blocked.');
	}
	if (job.approved === true) {
		return makeDecision(action, target, 'block', 'Approval has already been recorded; wait for the existing job flow to finish.');
	}
	if (job.verification?.ran !== true || !job.verification.passed) {
		return makeDecision(action, target, 'manual_review', 'Pre-apply verification must pass before apply approval.');
	}
	if (job.testFirst && !hasCompleteTestFirstEvidence(job)) {
		return makeDecision(action, target, 'manual_review', 'Test-first remediation must reproduce red and pass green before apply approval.');
	}
	if (history.some(candidate => candidate.id !== job.id && (candidate.status === 'applied' || isActiveStatus(candidate.status)))) {
		return makeDecision(action, target, 'block', 'Another active or applied job exists for this finding; apply remains blocked.');
	}
	return makeDecision(action, target, 'allow_with_approval', 'Pre-apply verification passed; only the existing explicit approval and apply flow may proceed.');
}

function evaluateRollout(action: SafetyActionRequest, context: EvaluationContext): SafetyActionDecision {
	if (!action.rollout) {
		return makeDecision(action, undefined, 'manual_review', 'Rollout requires aggregate baseline, candidate, and canary evaluation signals.');
	}
	const evaluationJobId = action.rollout.evaluation?.jobId;
	const evaluationFindingId = action.rollout.evaluation?.findingId;
	if ((action.jobId && evaluationJobId && action.jobId !== evaluationJobId)
		|| (action.findingId && evaluationFindingId && action.findingId !== evaluationFindingId)) {
		return makeDecision(action, undefined, 'manual_review', 'Rollout job and finding references must match the canary evaluation.');
	}
	const targetResult = resolveTarget(
		action.jobId ?? evaluationJobId,
		action.findingId ?? evaluationFindingId,
		context,
	);
	if (!targetResult.target) {
		return makeDecision(action, undefined, 'manual_review', targetResult.reason ?? 'Rollout requires a stable job or finding dependency.');
	}
	const target = targetResult.target;
	if ((evaluationJobId && target.job.id !== evaluationJobId)
		|| (evaluationFindingId && target.job.finding.id !== evaluationFindingId)) {
		return makeDecision(action, target, 'manual_review', 'Rollout job and finding references must match the canary evaluation.');
	}
	if (target.history[target.history.length - 1]?.id !== target.job.id
		|| target.history.some(candidate => candidate.id !== target.job.id && isActiveStatus(candidate.status))) {
		return makeDecision(action, target, 'block', 'Rollout requires the latest verified applied remediation with no active later job.');
	}
	if (target.job.status === 'cancelled') {
		return makeDecision(action, target, 'block', 'The remediation dependency was cancelled; rollout remains blocked.');
	}
	if (!isVerifiedApplied(target.job)) {
		return makeDecision(action, target, target.job.status === 'applied' || isCiRemediationUnsuccessfulStatus(target.job.status) ? 'manual_review' : 'block', 'Rollout requires a verified applied remediation dependency.');
	}
	const dependencyIssue = getDependencyIssue(action.dependsOn ?? [], context.jobsById);
	if (dependencyIssue) {
		return makeDecision(action, target, dependencyIssue.decision, dependencyIssue.reason);
	}
	let evaluationPlan: ReviewRolloutEvaluationPlan;
	try {
		evaluationPlan = buildReviewRolloutEvaluation(action.rollout);
	} catch {
		return makeDecision(action, target, 'manual_review', 'Rollout aggregate input is invalid; manual review is required.');
	}
	const usage = getRolloutUsage(action, evaluationPlan);
	if (usage.runsCompleted >= usage.maxRuns) {
		return makeDecision(action, target, 'block', 'The rollout run budget is exhausted.', usage, evaluationPlan);
	}
	if (evaluationPlan.evaluation && evaluationPlan.evaluation.sampleSize > usage.maxCanarySamples) {
		return makeDecision(action, target, 'block', 'The canary sample exceeds the planned rollout budget.', usage, evaluationPlan);
	}
	if (evaluationPlan.decision === 'promote') {
		return makeDecision(action, target, 'allow_with_approval', 'Canary evaluation supports promotion only through a separate explicit approval flow.', usage, evaluationPlan);
	}
	if (evaluationPlan.decision === 'rollback_review' || evaluationPlan.decision === 'manual_review') {
		return makeDecision(action, target, 'manual_review', evaluationPlan.reasons[0] ?? 'Rollout evidence requires manual review.', usage, evaluationPlan);
	}
	return makeDecision(action, target, 'block', evaluationPlan.reasons[0] ?? 'Canary evidence does not support promotion.', usage, evaluationPlan);
}

function resolveTarget(jobId: string | undefined, findingId: string | undefined, context: EvaluationContext): TargetResult {
	const job = jobId ? context.jobsById.get(jobId) : undefined;
	if (jobId && !job) {
		return { reason: 'The target job is not available in bounded history.' };
	}
	if (job && findingId && job.finding.id !== findingId) {
		return { reason: 'The target job and finding IDs do not match.' };
	}
	const resolvedFindingId = findingId ?? job?.finding.id;
	const history = resolvedFindingId ? context.historyByFinding.get(resolvedFindingId) ?? [] : [];
	const targetJob = job ?? (findingId ? history[history.length - 1] : undefined);
	if (!targetJob) {
		return { reason: 'The target job or finding is not available in bounded history.' };
	}
	return { target: { job: targetJob, history } };
}

function getDependencyIssue(
	dependsOn: readonly string[],
	jobsById: Map<string, AgentJob>,
): { decision: 'block' | 'manual_review'; reason: string } | undefined {
	for (const id of dependsOn) {
		const dependency = jobsById.get(id);
		if (!dependency) {
			return { decision: 'block', reason: `Dependency job ${id} is not available in bounded history.` };
		}
		if (dependency.status === 'cancelled' || isActiveStatus(dependency.status)) {
			return { decision: 'block', reason: `Dependency job ${id} is active, cancelled, or waiting for approval.` };
		}
		if (!isVerifiedApplied(dependency)) {
			return { decision: 'manual_review', reason: `Dependency job ${id} does not have verified applied evidence.` };
		}
	}
	return undefined;
}

function makeDecision(
	action: SafetyActionRequest,
	target: Target | undefined,
	decision: SafetyDecision,
	reason: string,
	usage?: SafetyActionUsageMetrics,
	evaluationPlan?: ReviewRolloutEvaluationPlan,
): SafetyActionDecision {
	const jobId = target?.job.id ?? action.jobId;
	const findingId = target?.job.finding.id ?? action.findingId;
	return {
		id: action.id,
		type: action.type,
		...(jobId ? { jobId } : {}),
		...(findingId ? { findingId } : {}),
		...(evaluationPlan?.runId ? { runId: evaluationPlan.runId } : {}),
		...(evaluationPlan?.candidateId ? { candidateId: evaluationPlan.candidateId } : {}),
		decision,
		requiresApproval: decision !== 'block',
		validation: decision === 'manual_review' ? 'manual_review' : decision === 'allow_with_approval' ? action.type === 'rollout' ? 'benchmark' : 'explicit_approval' : 'none',
		reason,
		dependsOn: [...action.dependsOn ?? []],
		usage: usage ?? getRemediationUsage(action.type, target),
	};
}

function getRemediationUsage(type: SafetyActionType, target: Target | undefined): SafetyActionUsageMetrics {
	if (!target) {
		return {};
	}
	if (type === 'retry' || type === 'test_first') {
		return { attempts: target.history.length, maxAttempts: AGENT_JOB_MAX_ATTEMPTS };
	}
	if (type === 'apply') {
		return {
			attempts: target.history.length,
			applied: target.history.filter(job => job.status === 'applied').length,
			maxApplied: 1,
		};
	}
	return {};
}

function getRolloutUsage(action: SafetyActionRequest, plan: ReviewRolloutEvaluationPlan): RolloutUsageMetrics {
	return {
		runsCompleted: action.usage?.runsCompleted ?? 0,
		maxRuns: plan.canary.schedule.maxRuns,
		canarySamples: plan.evaluation?.sampleSize ?? 0,
		maxCanarySamples: plan.canary.sampleSize,
	};
}

function buildMetrics(decisions: readonly SafetyActionDecision[]): SafetyGovernorMetrics {
	return {
		totalActions: decisions.length,
		allowWithApproval: decisions.filter(item => item.decision === 'allow_with_approval').length,
		block: decisions.filter(item => item.decision === 'block').length,
		manualReview: decisions.filter(item => item.decision === 'manual_review').length,
		retryAttempts: decisions.filter(item => item.type === 'retry').reduce((sum, item) => sum + (item.usage.attempts ?? 0), 0),
		testFirstAttempts: decisions.filter(item => item.type === 'test_first').reduce((sum, item) => sum + (item.usage.attempts ?? 0), 0),
		applyRequests: decisions.filter(item => item.type === 'apply').length,
		rolloutRuns: decisions.reduce((sum, item) => sum + (item.usage.runsCompleted ?? 0), 0),
		canarySamples: decisions.reduce((sum, item) => sum + (item.usage.canarySamples ?? 0), 0),
	};
}

function normalizeJobs(jobs: readonly AgentJob[] | undefined): AgentJob[] {
	if (!Array.isArray(jobs)) {
		return [];
	}
	return jobs
		.filter(job => job && typeof job.id === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(job.id)
			&& job.finding && typeof job.finding.id === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(job.finding.id)
			&& JOB_STATUSES.has(job.status))
		.sort(compareJobs)
		.slice(-SAFETY_GOVERNOR_MAX_JOBS);
}

function normalizeActions(actions: readonly SafetyActionRequest[] | undefined): SafetyActionRequest[] {
	if (!Array.isArray(actions)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: SafetyActionRequest[] = [];
	for (const action of actions.slice(0, SAFETY_GOVERNOR_MAX_ACTIONS)) {
		if (!action || typeof action !== 'object') {
			continue;
		}
		const id = normalizeId(action.id);
		const type = ACTION_TYPES.has(action.type) ? action.type : undefined;
		if (!id || !type || ids.has(id)) {
			continue;
		}
		ids.add(id);
		const jobId = normalizeId(action.jobId);
		const findingId = normalizeId(action.findingId);
		const dependsOn = normalizeDependencies(action.dependsOn);
		const runsCompleted = action.usage?.runsCompleted;
		normalized.push({
			id,
			type,
			...(jobId ? { jobId } : {}),
			...(findingId ? { findingId } : {}),
			...(dependsOn.length > 0 ? { dependsOn } : {}),
			...(action.rollout ? { rollout: action.rollout } : {}),
			...(runsCompleted !== undefined ? { usage: { runsCompleted: nonNegativeInteger(runsCompleted) } } : {}),
		});
	}
	return normalized;
}

function normalizeDependencies(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const ids = value
		.map((entry: unknown) => normalizeId(entry))
		.filter((entry: unknown): entry is string => entry !== undefined);
	return [...new Set(ids)].slice(0, SAFETY_GOVERNOR_MAX_DEPENDENCIES);
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function nonNegativeInteger(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return (left.createdAt ?? '').localeCompare(right.createdAt ?? '')
		|| (left.updatedAt ?? '').localeCompare(right.updatedAt ?? '');
}

function isActiveStatus(status: AgentJobStatus): boolean {
	return status === 'queued' || status === 'running' || status === 'approval_required';
}

function isVerifiedApplied(job: AgentJob): boolean {
	return job.status === 'applied'
		&& job.verification?.ran === true
		&& job.verification.passed === true
		&& !(job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)
		&& (!job.testFirst || hasCompleteTestFirstEvidence(job));
}

function hasCompleteTestFirstEvidence(job: AgentJob): boolean {
	return job.testFirst?.preFix.ran === true
		&& job.testFirst.preFix.passed === false
		&& job.testFirst.postFix?.ran === true
		&& job.testFirst.postFix.passed === true;
}

function formatTarget(action: SafetyActionDecision): string {
	const parts: string[] = [];
	if (action.jobId) { parts.push(`job=${escapeText(action.jobId)}`); }
	if (action.findingId) { parts.push(`finding=${escapeText(action.findingId)}`); }
	if (action.runId) { parts.push(`run=${escapeText(action.runId)}`); }
	if (action.candidateId) { parts.push(`candidate=${escapeText(action.candidateId)}`); }
	return parts.length > 0 ? parts.join(' | ') : 'none';
}

function formatUsage(usage: SafetyActionUsageMetrics): string {
	const parts: string[] = [];
	if (usage.attempts !== undefined) { parts.push(`attempts=${usage.attempts}/${usage.maxAttempts ?? '—'}`); }
	if (usage.applied !== undefined) { parts.push(`applied=${usage.applied}/${usage.maxApplied ?? '—'}`); }
	if (usage.runsCompleted !== undefined) { parts.push(`runs=${usage.runsCompleted}/${usage.maxRuns ?? '—'}`); }
	if (usage.canarySamples !== undefined) { parts.push(`samples=${usage.canarySamples}/${usage.maxCanarySamples ?? '—'}`); }
	return parts.length > 0 ? parts.join(' | ') : 'none';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
