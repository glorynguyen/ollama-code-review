import type { CiRemediationFailureStage } from './ciRemediationFeedback';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';
import type {
	ReviewBenchmarkSignal,
	ReviewCiFeedbackSignal,
	ReviewLifecycleSignal,
} from './reviewFeedbackOptimizer';
import {
	buildReviewKnowledgeSteward,
	type ReviewKnowledgePatternSignal,
	type ReviewKnowledgeStewardPlan,
} from './reviewKnowledgeSteward';

export const REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS = 20;
export const REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES = 20;

const FAILURE_STAGES: readonly CiRemediationFailureStage[] = [
	'generate',
	'pre_apply_verification',
	'approval',
	'apply',
	'post_apply_verification',
	'runtime',
];

export interface ReviewOutcomeKnowledgeSignal {
	id?: string;
	patternId?: string;
	failureStage?: CiRemediationFailureStage;
	findingIds?: readonly string[];
	jobIds?: readonly string[];
	fileGlob?: string;
	category?: string;
	total?: number;
	outcomes?: number;
	recurring?: number;
	resolved?: number;
	recovered?: number;
	falsePositives?: number;
	testFirstComplete?: number;
	testFirstIncomplete?: number;
	postApplyPassed?: number;
	postApplyFailed?: number;
}

export interface ReviewOutcomeKnowledgePattern extends ReviewKnowledgePatternSignal {
	findingIds?: string[];
	jobIds?: string[];
	failureStage?: CiRemediationFailureStage;
	testFirstComplete?: number;
	testFirstIncomplete?: number;
	postApplyPassed?: number;
	postApplyFailed?: number;
}

export interface ReviewOutcomeKnowledgeLoopInput {
	outcomes?: readonly ReviewOutcomeKnowledgeSignal[];
	lifecycle?: ReviewLifecycleSignal;
	benchmarks?: readonly ReviewBenchmarkSignal[];
	ciFeedback?: Partial<ReviewCiFeedbackSignal>;
	existingKnowledgeIds?: readonly string[];
}

export interface ReviewOutcomeKnowledgeMetrics {
	totalPatterns: number;
	totalFindings: number;
	failedFindings: number;
	recoveredFindings: number;
	recoveryRate: number;
	testFirstComplete: number;
	testFirstIncomplete: number;
	postApplyPassed: number;
	postApplyFailed: number;
}

export type ReviewOutcomeKnowledgeLoopPlan = Omit<ReviewKnowledgeStewardPlan, 'approval'> & {
	outcomes: ReviewOutcomeKnowledgePattern[];
	outcomeMetrics: ReviewOutcomeKnowledgeMetrics;
	approval: ReviewKnowledgeStewardPlan['approval'] & {
		providerCalls: false;
		jobCreation: false;
		retry: false;
		testFirst: false;
		apply: false;
		verificationExecution: false;
	};
};

export function buildReviewOutcomeKnowledgeLoop(
	input: ReviewOutcomeKnowledgeLoopInput = {},
): ReviewOutcomeKnowledgeLoopPlan {
	const outcomes = normalizeOutcomeSignals(input.outcomes);
	const outcomeMetrics = buildOutcomeMetrics(outcomes);
	const ciFeedback = input.ciFeedback ?? {
		failedFindings: outcomeMetrics.failedFindings + outcomeMetrics.recoveredFindings,
		manualReview: outcomeMetrics.testFirstIncomplete + outcomeMetrics.postApplyFailed,
		retryRecommended: 0,
		recoveredFindings: outcomeMetrics.recoveredFindings,
		recoveryRate: outcomeMetrics.recoveryRate,
	};
	const knowledgePlan = buildReviewKnowledgeSteward({
		...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
		...(input.benchmarks ? { benchmarks: input.benchmarks } : {}),
		ciFeedback,
		patterns: outcomes,
		...(input.existingKnowledgeIds ? { existingKnowledgeIds: input.existingKnowledgeIds } : {}),
	});
	return {
		...knowledgePlan,
		outcomes,
		outcomeMetrics,
		approval: {
			...knowledgePlan.approval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			testFirst: false,
			apply: false,
			verificationExecution: false,
		},
	};
}

export function formatReviewOutcomeKnowledgeLoopSummary(plan: ReviewOutcomeKnowledgeLoopPlan): string {
	const lines = [
		'## Agentic Review Outcome Knowledge Loop',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Aggregate outcomes',
		'',
		`- Patterns: ${plan.outcomeMetrics.totalPatterns} | Findings: ${plan.outcomeMetrics.totalFindings} | Failed: ${plan.outcomeMetrics.failedFindings} | Recovered: ${plan.outcomeMetrics.recoveredFindings} (${formatPercent(plan.outcomeMetrics.recoveryRate)})`,
		`- Test-first evidence: ${plan.outcomeMetrics.testFirstComplete} complete | ${plan.outcomeMetrics.testFirstIncomplete} incomplete | Post-apply: ${plan.outcomeMetrics.postApplyPassed} passed | ${plan.outcomeMetrics.postApplyFailed} failed`,
	];
	if (plan.outcomes.length > 0) {
		lines.push('', '### Outcome patterns', '');
		for (const pattern of plan.outcomes) {
			lines.push(`- **${escapeText(pattern.id)}**: ${pattern.total} total | ${pattern.recurring ?? 0} recurring | ${pattern.resolved ?? 0} resolved${pattern.failureStage ? ` | ${escapeText(pattern.failureStage)}` : ''}`);
		}
	}
	if (plan.recommendations.length > 0) {
		lines.push('', '### Knowledge recommendations', '');
		for (const recommendation of plan.recommendations) {
			lines.push(`- **${escapeText(recommendation.title)}** (\`${recommendation.kind}\`, ${recommendation.priority}): ${escapeText(recommendation.rationale)}`);
			lines.push(`  Validation: \`${recommendation.validation}\` | Target: ${formatTarget(recommendation.target)}`);
		}
	}
	if (plan.omittedRecommendations > 0) {
		lines.push(`**Omitted recommendations:** ${plan.omittedRecommendations}`);
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Knowledge base change: no',
		'- Rules change: no',
		'- Configuration change: no',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Test-first creation: no',
		'- Apply: no',
		'- Verification execution: no',
		'- Push or deploy: no',
		'',
		'Read-only outcome knowledge loop: no knowledge, rule, profile, prompt, skill, model, job, or other configuration was changed. Explicit approval and the required validation are still required.',
	);
	return lines.join('\n');
}

function normalizeOutcomeSignals(
	signals: readonly ReviewOutcomeKnowledgeSignal[] | undefined,
): ReviewOutcomeKnowledgePattern[] {
	if (!Array.isArray(signals)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: ReviewOutcomeKnowledgePattern[] = [];
	for (const signal of signals.slice(0, REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS)) {
		if (!signal || typeof signal !== 'object') {
			continue;
		}
		const failureStage = normalizeFailureStage(signal.failureStage);
		const id = normalizeId(signal.id ?? signal.patternId)
			?? (failureStage ? `outcome-${failureStage}` : undefined);
		const total = nonNegativeInteger(signal.total ?? signal.outcomes);
		if (!id || ids.has(id) || total < 1) {
			continue;
		}
		const recovered = nonNegativeInteger(signal.resolved ?? signal.recovered);
		const recurring = signal.recurring !== undefined
			? nonNegativeInteger(signal.recurring)
			: signal.outcomes !== undefined && signal.recovered !== undefined
				? nonNegativeInteger(signal.outcomes - signal.recovered)
				: 0;
		const falsePositives = nonNegativeInteger(signal.falsePositives);
		if (recurring > total || recovered > total || falsePositives > total) {
			continue;
		}
		const fileGlob = normalizeText(signal.fileGlob);
		const category = normalizeText(signal.category);
		ids.add(id);
		normalized.push({
			id,
			...(fileGlob ? { fileGlob } : {}),
			...(category ? { category } : {}),
			total,
			recurring,
			resolved: recovered,
			falsePositives,
			...(failureStage ? { failureStage } : {}),
			...normalizeReferences(signal.findingIds, 'findingIds'),
			...normalizeReferences(signal.jobIds, 'jobIds'),
			...normalizeOptionalCount(signal.testFirstComplete, 'testFirstComplete'),
			...normalizeOptionalCount(signal.testFirstIncomplete, 'testFirstIncomplete'),
			...normalizeOptionalCount(signal.postApplyPassed, 'postApplyPassed'),
			...normalizeOptionalCount(signal.postApplyFailed, 'postApplyFailed'),
		});
	}
	return normalized;
}

function buildOutcomeMetrics(patterns: readonly ReviewOutcomeKnowledgePattern[]): ReviewOutcomeKnowledgeMetrics {
	const totalFindings = patterns.reduce((sum, pattern) => sum + pattern.total, 0);
	const failedFindings = patterns.reduce((sum, pattern) => sum + (pattern.recurring ?? 0), 0);
	const recoveredFindings = patterns.reduce((sum, pattern) => sum + (pattern.resolved ?? 0), 0);
	const outcomes = failedFindings + recoveredFindings;
	return {
		totalPatterns: patterns.length,
		totalFindings,
		failedFindings,
		recoveredFindings,
		recoveryRate: outcomes === 0 ? 0 : recoveredFindings / outcomes,
		testFirstComplete: patterns.reduce((sum, pattern) => sum + (pattern.testFirstComplete ?? 0), 0),
		testFirstIncomplete: patterns.reduce((sum, pattern) => sum + (pattern.testFirstIncomplete ?? 0), 0),
		postApplyPassed: patterns.reduce((sum, pattern) => sum + (pattern.postApplyPassed ?? 0), 0),
		postApplyFailed: patterns.reduce((sum, pattern) => sum + (pattern.postApplyFailed ?? 0), 0),
	};
}

function normalizeReferences(value: unknown, field: 'findingIds' | 'jobIds'): { findingIds?: string[]; jobIds?: string[] } {
	if (!Array.isArray(value)) {
		return {};
	}
	const ids = [...new Set(value.filter((id): id is string => normalizeId(id) !== undefined))]
		.slice(0, REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES);
	return ids.length > 0 ? { [field]: ids } : {};
}

function normalizeOptionalCount(value: unknown, field: 'testFirstComplete' | 'testFirstIncomplete' | 'postApplyPassed' | 'postApplyFailed'): Record<string, number> {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0
		? { [field]: Math.floor(value) }
		: {};
}

function normalizeFailureStage(value: unknown): CiRemediationFailureStage | undefined {
	return FAILURE_STAGES.includes(value as CiRemediationFailureStage) ? value as CiRemediationFailureStage : undefined;
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function normalizeText(value: unknown): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const text = value.trim();
	return text && text.length <= 120 && !/[\r\n]/.test(text) ? text : undefined;
}

function nonNegativeInteger(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function formatPercent(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function formatTarget(target: ReviewKnowledgeStewardPlan['recommendations'][number]['target']): string {
	const parts: string[] = [];
	if (target.patternId) { parts.push(`pattern=${escapeText(target.patternId)}`); }
	if (target.fileGlob) { parts.push(`glob=${escapeText(target.fileGlob)}`); }
	if (target.category) { parts.push(`category=${escapeText(target.category)}`); }
	if (target.model) { parts.push(`model=${escapeText(target.model)}`); }
	return parts.length > 0 ? parts.join(' | ') : 'none';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
