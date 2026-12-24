import {
	buildReviewFeedbackOptimization,
	type ReviewBenchmarkSignal,
	type ReviewCiFeedbackSignal,
	type ReviewFeedbackOptimizationPlan,
	type ReviewFeedbackValidation,
	type ReviewLifecycleSignal,
} from './reviewFeedbackOptimizer';
import {
	buildReviewChangeSimulation,
	type ReviewChangeCandidate,
	type ReviewChangeSignal,
	type ReviewChangeSimulationPlan,
} from './reviewChangeSimulator';
import {
	buildReviewRolloutPlan,
	type ReviewRolloutOptions,
	type ReviewRolloutPlan,
} from './reviewRolloutPlanner';
import {
	buildReviewKnowledgeSteward,
	type ReviewKnowledgePatternSignal,
	type ReviewKnowledgeStewardPlan,
} from './reviewKnowledgeSteward';

export type ReviewLoopStageId = 'feedback' | 'simulation' | 'rollout' | 'knowledge';
export type ReviewLoopStageStatus = 'approval_required' | 'manual_review' | 'none' | 'skipped';

export interface ReviewLoopOrchestratorInput {
	lifecycle?: ReviewLifecycleSignal;
	ciFeedback?: Partial<ReviewCiFeedbackSignal>;
	benchmarks?: readonly ReviewBenchmarkSignal[];
	currentProfile?: string;
	currentModel?: string;
	baseline?: ReviewChangeSignal;
	candidates?: readonly ReviewChangeCandidate[];
	candidateId?: string;
	rollout?: ReviewRolloutOptions;
	patterns?: readonly ReviewKnowledgePatternSignal[];
	existingKnowledgeIds?: readonly string[];
}

export type ReviewLoopStagePlan = ReviewFeedbackOptimizationPlan | ReviewChangeSimulationPlan | ReviewRolloutPlan | ReviewKnowledgeStewardPlan;

export interface ReviewLoopStage {
	id: ReviewLoopStageId;
	status: ReviewLoopStageStatus;
	requiresApproval: boolean;
	validation: ReviewFeedbackValidation;
	dependsOn: ReviewLoopStageId[];
	plan?: ReviewLoopStagePlan;
	reason?: string;
}

export interface ReviewLoopOrchestratorPlan {
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	validation: ReviewFeedbackValidation;
	stages: ReviewLoopStage[];
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		fileChanges: false;
		configurationChanges: false;
		pushOrDeploy: false;
	};
}

export function buildReviewLoopOrchestration(input: ReviewLoopOrchestratorInput = {}): ReviewLoopOrchestratorPlan {
	const feedbackPlan = buildReviewFeedbackOptimization({
		...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
		...(input.ciFeedback ? { ciFeedback: input.ciFeedback } : {}),
		...(input.benchmarks ? { benchmarks: input.benchmarks } : {}),
		...(input.currentProfile ? { currentProfile: input.currentProfile } : {}),
		...(input.currentModel ? { currentModel: input.currentModel } : {}),
	});
	const feedbackBlocked = feedbackPlan.status === 'manual_review';
	const stages: ReviewLoopStage[] = [computedStage('feedback', [], feedbackPlan)];
	let simulationStage: ReviewLoopStage;
	if (feedbackBlocked) {
		simulationStage = skippedStage('simulation', ['feedback'], 'Upstream feedback requires manual review.', 'manual_review');
	} else if (!input.baseline) {
		simulationStage = skippedStage('simulation', ['feedback'], 'Baseline is required for change simulation.');
	} else {
		simulationStage = computedStage('simulation', ['feedback'], buildReviewChangeSimulation({
			baseline: input.baseline,
			...(input.candidates ? { candidates: input.candidates } : {}),
		}));
	}
	stages.push(simulationStage);
	let rolloutStage: ReviewLoopStage;
	if (feedbackBlocked || simulationStage.status === 'manual_review') {
		rolloutStage = skippedStage('rollout', ['simulation'], 'Upstream simulation requires manual review.', 'manual_review');
	} else if (simulationStage.status === 'skipped') {
		rolloutStage = skippedStage('rollout', ['simulation'], 'Change simulation was skipped.');
	} else if (simulationStage.status !== 'approval_required' || !input.baseline) {
		rolloutStage = skippedStage('rollout', ['simulation'], 'No promotable candidate is available for rollout.');
	} else {
		rolloutStage = computedStage('rollout', ['simulation'], buildReviewRolloutPlan({
			baseline: input.baseline,
			...(input.candidates ? { candidates: input.candidates } : {}),
			...(input.candidateId ? { candidateId: input.candidateId } : {}),
			...(input.rollout ? { rollout: input.rollout } : {}),
		}));
	}
	stages.push(rolloutStage);
	const knowledgeStage = feedbackBlocked
		? skippedStage('knowledge', ['feedback'], 'Upstream feedback requires manual review.', 'manual_review')
		: computedStage('knowledge', ['feedback'], buildReviewKnowledgeSteward({
			...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
			...(input.ciFeedback ? { ciFeedback: input.ciFeedback } : {}),
			...(input.benchmarks ? { benchmarks: input.benchmarks } : {}),
			...(input.patterns ? { patterns: input.patterns } : {}),
			...(input.existingKnowledgeIds ? { existingKnowledgeIds: input.existingKnowledgeIds } : {}),
		}));
	stages.push(knowledgeStage);
	const hasManualStage = stages.some(stage => stage.status === 'manual_review'
		|| (stage.status === 'skipped' && stage.validation === 'manual_review'));
	const hasManualValidation = stages.some(stage => stage.validation === 'manual_review' || stage.validation === 'benchmark_and_manual_review');
	const hasBenchmarkValidation = stages.some(stage => stage.validation === 'benchmark' || stage.validation === 'benchmark_and_manual_review');
	const hasApproval = stages.some(stage => stage.status === 'approval_required');
	const status = hasManualStage || (hasManualValidation && !hasApproval) ? 'manual_review' : hasApproval ? 'approval_required' : 'none';
	const requiresApproval = status !== 'none';
	return {
		status,
		requiresApproval,
		dryRun: true,
		validation: hasBenchmarkValidation && hasManualValidation
			? 'benchmark_and_manual_review'
			: hasBenchmarkValidation ? 'benchmark' : hasManualValidation ? 'manual_review' : 'none',
		stages,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			fileChanges: false,
			configurationChanges: false,
			pushOrDeploy: false,
		},
	};
}

export function formatReviewLoopOrchestrationSummary(plan: ReviewLoopOrchestratorPlan): string {
	const lines = [
		'## Agentic Review Loop Orchestrator',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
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
	lines.push('', '### Approval boundary', '');
	lines.push('- Provider calls: no');
	lines.push('- Job creation: no');
	lines.push('- File changes: no');
	lines.push('- Configuration changes: no');
	lines.push('- Push or deploy: no');
	lines.push('', 'Read-only orchestration plan: no stage was executed. Provider calls, job creation, file/configuration changes, pushes, and deploys still require separate explicit approval flows.');
	return lines.join('\n');
}

function computedStage(id: ReviewLoopStageId, dependsOn: ReviewLoopStageId[], plan: ReviewLoopStagePlan): ReviewLoopStage {
	return {
		id,
		dependsOn,
		status: plan.status,
		requiresApproval: plan.requiresApproval,
		validation: plan.validation,
		plan,
	};
}

function skippedStage(
	id: ReviewLoopStageId,
	dependsOn: ReviewLoopStageId[],
	reason: string,
	validation: 'none' | 'manual_review' = 'none',
): ReviewLoopStage {
	return { id, dependsOn, status: 'skipped', requiresApproval: false, validation, reason };
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
