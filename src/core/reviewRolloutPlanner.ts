import {
	buildReviewChangeSimulation,
	type ReviewChangeSimulation,
	type ReviewChangeSnapshot,
	type ReviewChangeTarget,
	type ReviewChangeValidation,
	type ReviewChangeSimulatorInput,
} from './reviewChangeSimulator';

export const REVIEW_ROLLOUT_MIN_SAMPLE_SIZE = 3;
export const REVIEW_ROLLOUT_MAX_SAMPLE_SIZE = 20;
export const REVIEW_ROLLOUT_MIN_CANARY_PERCENT = 1;
export const REVIEW_ROLLOUT_MAX_CANARY_PERCENT = 50;
export const REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES = 15;
export const REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES = 10080;
export const REVIEW_ROLLOUT_MIN_RUNS = 1;
export const REVIEW_ROLLOUT_MAX_RUNS = 10;

const DEFAULT_SAMPLE_SIZE = 5;
const DEFAULT_CANARY_PERCENT = 10;
const DEFAULT_INTERVAL_MINUTES = 60;
const DEFAULT_MAX_RUNS = 3;
const DEFAULT_ROLLBACK_RATE = 0.05;

export interface ReviewRolloutRollbackThresholds {
	recallDrop?: number;
	falsePositiveIncrease?: number;
	averageScoreDrop?: number;
	anchorAccuracyDrop?: number;
}

export interface ReviewRolloutOptions {
	sampleSize?: number;
	canaryPercent?: number;
	schedule?: {
		intervalMinutes?: number;
		maxRuns?: number;
	};
	rollback?: ReviewRolloutRollbackThresholds;
}

export interface ReviewRolloutPlannerInput extends ReviewChangeSimulatorInput {
	candidateId?: string;
	rollout?: ReviewRolloutOptions;
}

export interface ReviewRolloutPlan {
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	validation: ReviewChangeValidation;
	candidateId?: string;
	target: ReviewChangeTarget;
	baseline: ReviewChangeSnapshot;
	simulation?: ReviewChangeSimulation;
	canary: {
		sampleSize: number;
		canaryPercent: number;
		schedule: {
			intervalMinutes: number;
			maxRuns: number;
			mode: 'dry_run';
		};
	};
	rollback: Required<ReviewRolloutRollbackThresholds>;
	approval: {
		required: boolean;
		liveProviderRun: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
	reasons: string[];
}

interface NormalizedRolloutOptions {
	sampleSize: number;
	canaryPercent: number;
	intervalMinutes: number;
	maxRuns: number;
	rollback: Required<ReviewRolloutRollbackThresholds>;
}

export function buildReviewRolloutPlan(input: ReviewRolloutPlannerInput): ReviewRolloutPlan {
	const options = normalizeOptions(input.rollout);
	const simulationPlan = buildReviewChangeSimulation({
		baseline: input.baseline,
		candidates: input.candidates,
	});
	const hasRequestedCandidate = input.candidateId !== undefined;
	const selectedId = input.candidateId ?? simulationPlan.recommendedCandidateId ?? simulationPlan.simulations[0]?.id;
	const simulation = selectedId
		? simulationPlan.simulations.find(item => item.id === selectedId)
		: undefined;
	const status = !simulation
		? hasRequestedCandidate || simulationPlan.status === 'manual_review' ? 'manual_review' : 'none'
		: simulation.decision === 'promote'
			? 'approval_required'
			: simulation.decision === 'keep_baseline' ? 'none' : 'manual_review';
	const requiresApproval = status !== 'none';
	const reasons = simulation
		? simulation.decision === 'promote'
			? [...simulation.reasons, 'Canary execution is dry-run only; live provider runs and configuration rollout require explicit approval.']
			: simulation.reasons
		: [hasRequestedCandidate
			? 'The requested candidate is not present in the bounded simulation output.'
			: simulationPlan.status === 'none'
				? 'No promotable candidate is available for rollout.'
				: 'The simulation did not produce an eligible candidate for rollout.'];
	return {
		status,
		requiresApproval,
		dryRun: true,
		validation: status === 'approval_required' ? 'benchmark' : status === 'manual_review' ? 'manual_review' : 'none',
		...(simulation ? { candidateId: simulation.id, simulation } : {}),
		target: simulation?.target ?? {},
		baseline: simulationPlan.baseline,
		canary: {
			sampleSize: options.sampleSize,
			canaryPercent: options.canaryPercent,
			schedule: {
				intervalMinutes: options.intervalMinutes,
				maxRuns: options.maxRuns,
				mode: 'dry_run',
			},
		},
		rollback: options.rollback,
		approval: {
			required: requiresApproval,
			liveProviderRun: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
		reasons,
	};
}

export function formatReviewRolloutSummary(plan: ReviewRolloutPlan): string {
	const lines = [
		'## Agentic Review Rollout Planner',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Candidate',
		'',
		`- ID: ${plan.candidateId ? escapeText(plan.candidateId) : 'none'}`,
		`- Target: ${formatTarget(plan.target)}`,
		'',
		'### Canary plan',
		'',
		`- Sample size: ${plan.canary.sampleSize}`,
		`- Canary percentage: ${plan.canary.canaryPercent}%`,
		`- Schedule: every ${plan.canary.schedule.intervalMinutes} minutes, up to ${plan.canary.schedule.maxRuns} runs (${plan.canary.schedule.mode})`,
		'',
		'### Rollback thresholds',
		'',
		`- Recall drop: ${formatRate(plan.rollback.recallDrop)}`,
		`- False-positive increase: ${formatRate(plan.rollback.falsePositiveIncrease)}`,
		`- Average-score drop: ${formatRate(plan.rollback.averageScoreDrop)}`,
		`- Anchor-accuracy drop: ${formatRate(plan.rollback.anchorAccuracyDrop)}`,
		'',
		'### Approval boundary',
		'',
		'- Live provider run: no',
		'- Configuration change: no',
		'- Push or deploy: no',
		'',
		'### Reasons',
		'',
		...plan.reasons.map(reason => `- ${escapeText(reason)}`),
		'',
		'Read-only rollout plan: no provider calls, schedules, configuration changes, pushes, or deploys were executed. Explicit approval is required before any live benchmark or rollout.',
	];
	return lines.join('\n');
}

function normalizeOptions(options: ReviewRolloutOptions | undefined): NormalizedRolloutOptions {
	return {
		sampleSize: boundedInteger(options?.sampleSize, DEFAULT_SAMPLE_SIZE, REVIEW_ROLLOUT_MIN_SAMPLE_SIZE, REVIEW_ROLLOUT_MAX_SAMPLE_SIZE),
		canaryPercent: boundedInteger(options?.canaryPercent, DEFAULT_CANARY_PERCENT, REVIEW_ROLLOUT_MIN_CANARY_PERCENT, REVIEW_ROLLOUT_MAX_CANARY_PERCENT),
		intervalMinutes: boundedInteger(options?.schedule?.intervalMinutes, DEFAULT_INTERVAL_MINUTES, REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES, REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES),
		maxRuns: boundedInteger(options?.schedule?.maxRuns, DEFAULT_MAX_RUNS, REVIEW_ROLLOUT_MIN_RUNS, REVIEW_ROLLOUT_MAX_RUNS),
		rollback: {
			recallDrop: boundedRate(options?.rollback?.recallDrop, DEFAULT_ROLLBACK_RATE),
			falsePositiveIncrease: boundedRate(options?.rollback?.falsePositiveIncrease, DEFAULT_ROLLBACK_RATE),
			averageScoreDrop: boundedRate(options?.rollback?.averageScoreDrop, DEFAULT_ROLLBACK_RATE),
			anchorAccuracyDrop: boundedRate(options?.rollback?.anchorAccuracyDrop, DEFAULT_ROLLBACK_RATE),
		},
	};
}

function boundedInteger(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
	return value !== undefined && Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function boundedRate(value: number | undefined, fallback: number): number {
	return value !== undefined && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function formatRate(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function formatTarget(target: ReviewChangeTarget): string {
	const parts: string[] = [];
	if (target.profile) { parts.push(`profile=${escapeText(target.profile)}`); }
	if (target.model) { parts.push(`model=${escapeText(target.model)}`); }
	if (target.promptVariant) { parts.push(`prompt=${escapeText(target.promptVariant)}`); }
	return parts.length > 0 ? parts.join(' | ') : 'none';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
