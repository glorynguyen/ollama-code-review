import {
	buildReviewRolloutPlan,
	REVIEW_ROLLOUT_MAX_SAMPLE_SIZE,
	REVIEW_ROLLOUT_MIN_SAMPLE_SIZE,
	type ReviewRolloutOptions,
	type ReviewRolloutPlan,
} from './reviewRolloutPlanner';
import {
	REVIEW_CHANGE_SIMULATOR_ID_PATTERN,
	REVIEW_CHANGE_SIMULATOR_MAX_ANCHOR_ACCURACY_REGRESSION,
	REVIEW_CHANGE_SIMULATOR_MAX_FALSE_POSITIVE_INCREASE,
	REVIEW_CHANGE_SIMULATOR_MIN_EXPECTED,
	REVIEW_CHANGE_SIMULATOR_MIN_SCORE_GAIN,
	type ReviewChangeCandidate,
	type ReviewChangeDelta,
	type ReviewChangeSignal,
	type ReviewChangeSimulation,
	type ReviewChangeSnapshot,
} from './reviewChangeSimulator';

const DELTA_EPSILON = 1e-9;

export type ReviewRolloutEvaluationStatus = 'completed' | 'running' | 'failed' | 'cancelled';
export type ReviewRolloutEvaluationDecision = 'continue' | 'promote' | 'rollback_review' | 'manual_review' | 'insufficient_evidence';
export type ReviewRolloutEvaluationValidation = 'benchmark' | 'manual_review' | 'none';

export interface ReviewRolloutEvaluationSignal {
	runId: string;
	jobId?: string;
	findingId?: string;
	status: ReviewRolloutEvaluationStatus;
	sampleSize: number;
	totalExpected: number;
	recall: number;
	falsePositiveRate: number;
	anchorAccuracy: number;
	averageScore: number;
}

export interface ReviewRolloutEvaluatorInput {
	baseline: ReviewChangeSignal;
	candidate: ReviewChangeCandidate;
	rollout?: ReviewRolloutOptions;
	evaluation: ReviewRolloutEvaluationSignal;
}

export interface ReviewRolloutEvaluationPlan {
	decision: ReviewRolloutEvaluationDecision;
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	validation: ReviewRolloutEvaluationValidation;
	runId?: string;
	jobId?: string;
	findingId?: string;
	candidateId?: string;
	baseline: ReviewChangeSnapshot;
	simulation?: ReviewChangeSimulation;
	canary: ReviewRolloutPlan['canary'];
	rollback: ReviewRolloutPlan['rollback'];
	evaluation?: ReviewRolloutEvaluationSignal;
	delta?: ReviewChangeDelta;
	reasons: string[];
	approval: {
		required: boolean;
		promote: false;
		rollback: false;
		liveProviderRun: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

interface EvaluationContext {
	baseline: ReviewChangeSnapshot;
	simulation?: ReviewChangeSimulation;
	canary: ReviewRolloutPlan['canary'];
	rollback: ReviewRolloutPlan['rollback'];
	candidateId?: string;
	runId?: string;
	jobId?: string;
	findingId?: string;
	evaluation?: ReviewRolloutEvaluationSignal;
	delta?: ReviewChangeDelta;
}

export function buildReviewRolloutEvaluation(input: ReviewRolloutEvaluatorInput): ReviewRolloutEvaluationPlan {
	const rolloutPlan = buildReviewRolloutPlan({
		baseline: input.baseline,
		candidates: [input.candidate],
		...(input.rollout ? { rollout: input.rollout } : {}),
	});
	const simulation = rolloutPlan.simulation;
	const context: EvaluationContext = {
		baseline: rolloutPlan.baseline,
		...(simulation ? { simulation } : {}),
		canary: rolloutPlan.canary,
		rollback: rolloutPlan.rollback,
		...(simulation ? { candidateId: simulation.id } : {}),
	};
	const normalizedEvaluation = normalizeEvaluation(input.evaluation);
	if (!normalizedEvaluation) {
		return makePlan(context, 'manual_review', ['The rollout evaluation must contain a stable run ID, a valid status, bounded sample metrics, and unit-interval aggregate rates.']);
	}
	const evaluation = normalizedEvaluation;
	const evaluationContext: EvaluationContext = {
		...context,
		runId: evaluation.runId,
		...(evaluation.jobId ? { jobId: evaluation.jobId } : {}),
		...(evaluation.findingId ? { findingId: evaluation.findingId } : {}),
		evaluation,
	};
	if (evaluation.status === 'failed' || evaluation.status === 'cancelled') {
		return makePlan(evaluationContext, 'manual_review', [`The canary run is ${evaluation.status}; manual review is required before any rollout decision.`]);
	}
	if (!simulation) {
		return makePlan(evaluationContext, 'manual_review', ['Baseline or candidate aggregate signals are invalid.']);
	}
	if (simulation.decision === 'manual_review') {
		return makePlan(evaluationContext, 'manual_review', ['The candidate simulation requires manual review before rollout evaluation.']);
	}
	if (simulation.decision === 'insufficient_evidence') {
		return makePlan(evaluationContext, 'insufficient_evidence', ['Baseline and candidate need at least 3 cases and 3 expected findings for a reliable comparison.']);
	}
	if (evaluation.status === 'running') {
		return makePlan(evaluationContext, 'insufficient_evidence', ['The canary run is still running; evaluation is incomplete.']);
	}
	const requiredSampleSize = Math.max(REVIEW_ROLLOUT_MIN_SAMPLE_SIZE, rolloutPlan.canary.sampleSize);
	if (evaluation.sampleSize < requiredSampleSize || evaluation.totalExpected < REVIEW_CHANGE_SIMULATOR_MIN_EXPECTED) {
		return makePlan(
			evaluationContext,
			'insufficient_evidence',
			[`The completed canary needs at least ${requiredSampleSize} cases and ${REVIEW_CHANGE_SIMULATOR_MIN_EXPECTED} expected findings.`],
		);
	}
	const baseline = rolloutPlan.baseline.metrics;
	const rawDelta = {
		recall: evaluation.recall - baseline.recall,
		falsePositiveRate: evaluation.falsePositiveRate - baseline.falsePositiveRate,
		anchorAccuracy: evaluation.anchorAccuracy - baseline.anchorAccuracy,
		averageScore: evaluation.averageScore - baseline.averageScore,
	};
	const delta = {
		recall: roundRate(rawDelta.recall),
		falsePositiveRate: roundRate(rawDelta.falsePositiveRate),
		anchorAccuracy: roundRate(rawDelta.anchorAccuracy),
		averageScore: roundRate(rawDelta.averageScore),
	};
	const deltaContext = { ...evaluationContext, delta };
	const rollbackReasons = getRollbackReasons(rawDelta, rolloutPlan.rollback);
	if (rollbackReasons.length > 0) {
		return makePlan(deltaContext, 'rollback_review', rollbackReasons);
	}
	if (isPromotion(rawDelta)) {
		return makePlan(deltaContext, 'promote', [`Canary average score improves by ${formatDelta(delta.averageScore)} without material quality regression.`]);
	}
	return makePlan(deltaContext, 'continue', ['Canary results do not exceed the promotion threshold; continue observation without changing the baseline.']);
}

export function formatReviewRolloutEvaluationSummary(plan: ReviewRolloutEvaluationPlan): string {
	const lines = [
		'## Agentic Review Rollout Evaluator',
		'',
		`**Decision:** ${plan.decision}`,
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Evaluation',
		'',
		`- Run: ${plan.runId ? escapeText(plan.runId) : 'invalid'}`,
		`- Job: ${plan.jobId ? escapeText(plan.jobId) : 'none'}`,
		`- Finding: ${plan.findingId ? escapeText(plan.findingId) : 'none'}`,
		`- Candidate: ${plan.candidateId ? escapeText(plan.candidateId) : 'invalid'}`,
	];
	if (plan.evaluation) {
		const evaluation = plan.evaluation;
		const requiredSampleSize = Math.max(REVIEW_ROLLOUT_MIN_SAMPLE_SIZE, plan.canary.sampleSize);
		lines.push(
			`- Status: ${evaluation.status}`,
			`- Sample: ${evaluation.sampleSize}/${requiredSampleSize} required | Expected findings: ${evaluation.totalExpected}`,
			`- Canary: recall ${formatRate(evaluation.recall)} | false positives ${formatRate(evaluation.falsePositiveRate)} | anchors ${formatRate(evaluation.anchorAccuracy)} | score ${formatRate(evaluation.averageScore)}`,
		);
	}
	if (plan.delta) {
		lines.push(
			'',
			'### Delta from baseline',
		'',
		`- Recall: ${formatDelta(plan.delta.recall)} | false positives: ${formatDelta(plan.delta.falsePositiveRate)} | anchors: ${formatDelta(plan.delta.anchorAccuracy)} | score: ${formatDelta(plan.delta.averageScore)}`,
		);
	}
	lines.push(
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
		'- Promote: no',
		'- Rollback: no',
		'- Live provider run: no',
		'- Configuration change: no',
		'- Push or deploy: no',
		'',
		'### Reasons',
		'',
		...plan.reasons.map(reason => `- ${escapeText(reason)}`),
		'',
		'Read-only rollout evaluation: no promotion, rollback, provider calls, configuration changes, pushes, or deploys were executed. Promote and rollback decisions require separate explicit approval flows.',
	);
	return lines.join('\n');
}

function normalizeEvaluation(value: ReviewRolloutEvaluationSignal | undefined): ReviewRolloutEvaluationSignal | undefined {
	if (!value || typeof value !== 'object') {
		return undefined;
	}
	const runId = normalizeId(value.runId);
	const jobId = value.jobId === undefined ? undefined : normalizeId(value.jobId);
	const findingId = value.findingId === undefined ? undefined : normalizeId(value.findingId);
	if (!runId || (value.jobId !== undefined && !jobId) || (value.findingId !== undefined && !findingId)
		|| !['completed', 'running', 'failed', 'cancelled'].includes(value.status)
		|| !Number.isInteger(value.sampleSize) || value.sampleSize < 1 || value.sampleSize > REVIEW_ROLLOUT_MAX_SAMPLE_SIZE
		|| !Number.isInteger(value.totalExpected) || value.totalExpected < 0
		|| !isUnitInterval(value.recall) || !isUnitInterval(value.falsePositiveRate)
		|| !isUnitInterval(value.anchorAccuracy) || !isUnitInterval(value.averageScore)) {
		return undefined;
	}
	return {
		runId,
		...(jobId ? { jobId } : {}),
		...(findingId ? { findingId } : {}),
		status: value.status,
		sampleSize: value.sampleSize,
		totalExpected: value.totalExpected,
		recall: value.recall,
		falsePositiveRate: value.falsePositiveRate,
		anchorAccuracy: value.anchorAccuracy,
		averageScore: value.averageScore,
	};
}

function getRollbackReasons(
	delta: ReviewChangeDelta,
	thresholds: ReviewRolloutPlan['rollback'],
): string[] {
	const reasons: string[] = [];
	if (delta.recall < -thresholds.recallDrop - DELTA_EPSILON) {
		reasons.push('Canary recall drop exceeds the rollback threshold.');
	}
	if (delta.falsePositiveRate > thresholds.falsePositiveIncrease + DELTA_EPSILON) {
		reasons.push('Canary false-positive increase exceeds the rollback threshold.');
	}
	if (delta.averageScore < -thresholds.averageScoreDrop - DELTA_EPSILON) {
		reasons.push('Canary average-score drop exceeds the rollback threshold.');
	}
	if (delta.anchorAccuracy < -thresholds.anchorAccuracyDrop - DELTA_EPSILON) {
		reasons.push('Canary anchor-accuracy drop exceeds the rollback threshold.');
	}
	return reasons;
}

function isPromotion(delta: ReviewChangeDelta): boolean {
	return delta.averageScore >= REVIEW_CHANGE_SIMULATOR_MIN_SCORE_GAIN - DELTA_EPSILON
		&& delta.recall >= -DELTA_EPSILON
		&& delta.falsePositiveRate <= REVIEW_CHANGE_SIMULATOR_MAX_FALSE_POSITIVE_INCREASE + DELTA_EPSILON
		&& delta.anchorAccuracy >= -REVIEW_CHANGE_SIMULATOR_MAX_ANCHOR_ACCURACY_REGRESSION - DELTA_EPSILON;
}

function makePlan(
	context: EvaluationContext,
	decision: ReviewRolloutEvaluationDecision,
	reasons: string[],
): ReviewRolloutEvaluationPlan {
	const status = decision === 'promote' ? 'approval_required' : decision === 'continue' ? 'none' : 'manual_review';
	const requiresApproval = status !== 'none';
	return {
		decision,
		status,
		requiresApproval,
		dryRun: true,
		validation: decision === 'promote' || decision === 'continue' ? 'benchmark' : 'manual_review',
		...(context.runId ? { runId: context.runId } : {}),
		...(context.jobId ? { jobId: context.jobId } : {}),
		...(context.findingId ? { findingId: context.findingId } : {}),
		...(context.candidateId ? { candidateId: context.candidateId } : {}),
		baseline: context.baseline,
		...(context.simulation ? { simulation: context.simulation } : {}),
		canary: context.canary,
		rollback: context.rollback,
		...(context.evaluation ? { evaluation: context.evaluation } : {}),
		...(context.delta ? { delta: context.delta } : {}),
		reasons,
		approval: {
			required: requiresApproval,
			promote: false,
			rollback: false,
			liveProviderRun: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function isUnitInterval(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function roundRate(value: number): number {
	return Math.round(value * 1000) / 1000;
}

function formatRate(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function formatDelta(value: number): string {
	return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
