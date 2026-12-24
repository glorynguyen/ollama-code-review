import {
	normalizeBenchmarks,
	normalizeCiFeedback,
	normalizeLifecycle,
	REVIEW_FEEDBACK_ANCHOR_THRESHOLD,
	REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD,
	REVIEW_FEEDBACK_MIN_BENCHMARK_CASES,
	REVIEW_FEEDBACK_MIN_CI_FAILURES,
	REVIEW_FEEDBACK_MIN_DISMISSALS,
	REVIEW_FEEDBACK_MIN_EXPECTED,
	REVIEW_FEEDBACK_MIN_RECURRING,
	REVIEW_FEEDBACK_RECALL_THRESHOLD,
	type ReviewBenchmarkSignal,
	type ReviewCiFeedbackSignal,
	type ReviewFeedbackPriority,
	type ReviewFeedbackValidation,
	type ReviewLifecycleSignal,
} from './reviewFeedbackOptimizer';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS = 20;
export const REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS = 100;
export const REVIEW_KNOWLEDGE_STEWARD_MAX_RECOMMENDATIONS = 5;
export const REVIEW_KNOWLEDGE_STEWARD_MIN_PATTERN_OCCURRENCES = 3;

export interface ReviewKnowledgePatternSignal {
	id: string;
	fileGlob?: string;
	category?: string;
	total: number;
	recurring?: number;
	resolved?: number;
	falsePositives?: number;
}

export interface ReviewKnowledgeStewardInput {
	lifecycle?: ReviewLifecycleSignal;
	ciFeedback?: Partial<ReviewCiFeedbackSignal>;
	benchmarks?: readonly ReviewBenchmarkSignal[];
	patterns?: readonly ReviewKnowledgePatternSignal[];
	existingKnowledgeIds?: readonly string[];
}

export type ReviewKnowledgeRecommendationKind = 'knowledge' | 'rule' | 'manual_review';

export interface ReviewKnowledgeTarget {
	patternId?: string;
	fileGlob?: string;
	category?: string;
	model?: string;
}

export interface ReviewKnowledgeRecommendation {
	id: string;
	kind: ReviewKnowledgeRecommendationKind;
	priority: ReviewFeedbackPriority;
	title: string;
	rationale: string;
	target: ReviewKnowledgeTarget;
	evidence: Record<string, string | number>;
	validation: 'benchmark' | 'manual_review';
}

export interface ReviewKnowledgeStewardPlan {
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	validation: ReviewFeedbackValidation;
	metrics: {
		lifecycle: Required<ReviewLifecycleSignal>;
		benchmarks: ReviewBenchmarkSignal[];
		ciFeedback: ReviewCiFeedbackSignal;
		patterns: ReviewKnowledgePatternSignal[];
	};
	recommendations: ReviewKnowledgeRecommendation[];
	omittedRecommendations: number;
	approval: {
		required: boolean;
		knowledgeBaseChange: false;
		rulesChange: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

export function buildReviewKnowledgeSteward(input: ReviewKnowledgeStewardInput = {}): ReviewKnowledgeStewardPlan {
	const lifecycle = normalizeLifecycle(input.lifecycle);
	const benchmarks = normalizeBenchmarks(input.benchmarks);
	const ciFeedback = normalizeCiFeedback(input.ciFeedback);
	const patterns = normalizePatterns(input.patterns);
	const existingKnowledgeIds = normalizeExistingIds(input.existingKnowledgeIds);
	const recommendations: ReviewKnowledgeRecommendation[] = [];
	const ids = new Set<string>();
	const add = (recommendation: ReviewKnowledgeRecommendation): void => {
		if (!ids.has(recommendation.id)) {
			ids.add(recommendation.id);
			recommendations.push(recommendation);
		}
	};
	const benchmarkGuidance = benchmarks
		.filter(item => item.totalCases >= REVIEW_FEEDBACK_MIN_BENCHMARK_CASES
			&& item.totalExpected >= REVIEW_FEEDBACK_MIN_EXPECTED
			&& (item.recall < REVIEW_FEEDBACK_RECALL_THRESHOLD
				|| item.falsePositiveRate >= REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD
				|| item.anchorAccuracy < REVIEW_FEEDBACK_ANCHOR_THRESHOLD))
		.sort((left, right) => left.recall - right.recall
			|| left.anchorAccuracy - right.anchorAccuracy
			|| (left.model ?? '').localeCompare(right.model ?? ''))[0];
	if (benchmarkGuidance) {
		add({
			id: `benchmark-guidance-${benchmarkGuidance.model ?? 'unknown'}`,
			kind: 'knowledge',
			priority: benchmarkGuidance.recall < 0.5 || benchmarkGuidance.anchorAccuracy < 0.6 || benchmarkGuidance.falsePositiveRate >= 0.4 ? 'high' : 'medium',
			title: 'Document benchmark review guidance',
			rationale: 'Benchmark quality signals need reusable review guidance; validate the proposed knowledge entry before changing review configuration.',
			target: benchmarkGuidance.model ? { model: benchmarkGuidance.model } : {},
			evidence: {
				model: benchmarkGuidance.model ?? 'unknown',
				totalExpected: benchmarkGuidance.totalExpected,
				recall: roundRate(benchmarkGuidance.recall),
				falsePositiveRate: roundRate(benchmarkGuidance.falsePositiveRate),
				anchorAccuracy: roundRate(benchmarkGuidance.anchorAccuracy),
				averageScore: roundRate(benchmarkGuidance.averageScore),
			},
			validation: 'benchmark',
		});
	}
	const lifecycleRate = lifecycle.totalFindings > 0 ? lifecycle.dismissedFalsePositives / lifecycle.totalFindings : 0;
	if (patterns.length === 0) {
		if (lifecycle.dismissedFalsePositives >= REVIEW_FEEDBACK_MIN_DISMISSALS && lifecycleRate >= REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD) {
			add({
				id: 'lifecycle-false-positive-guidance',
				kind: 'knowledge',
				priority: lifecycleRate >= 0.4 ? 'high' : 'medium',
				title: 'Document false-positive review guidance',
				rationale: 'Aggregate false-positive dismissals need human-reviewed knowledge guidance; no suppression or rule is applied automatically.',
				target: {},
				evidence: {
					dismissedFalsePositives: lifecycle.dismissedFalsePositives,
					lifecycleFalsePositiveRate: roundRate(lifecycleRate),
				},
				validation: 'manual_review',
			});
		}
		const outcomes = lifecycle.recurring + lifecycle.resolved;
		if (lifecycle.recurring >= REVIEW_FEEDBACK_MIN_RECURRING && (outcomes === 0 || lifecycle.resolved / outcomes < 0.5)) {
			add({
				id: 'lifecycle-recurring-guidance',
				kind: 'knowledge',
				priority: 'medium',
				title: 'Document recurring review patterns',
				rationale: 'Recurring findings need reusable review guidance; validate with benchmark evidence before updating knowledge.',
				target: {},
				evidence: {
					recurring: lifecycle.recurring,
					resolved: lifecycle.resolved,
					resolutionRate: roundRate(outcomes === 0 ? 0 : lifecycle.resolved / outcomes),
				},
				validation: 'benchmark',
			});
		}
	}
	for (const pattern of patterns) {
		if (existingKnowledgeIds.has(pattern.id)) {
			continue;
		}
		const recurring = pattern.recurring ?? 0;
		const resolved = pattern.resolved ?? 0;
		const falsePositives = pattern.falsePositives ?? 0;
		const falsePositiveRate = pattern.total > 0 ? falsePositives / pattern.total : 0;
		const outcomes = recurring + resolved;
		const resolutionRate = outcomes > 0 ? resolved / outcomes : 0;
		const target: ReviewKnowledgeTarget = {
			patternId: pattern.id,
			...(pattern.fileGlob ? { fileGlob: pattern.fileGlob } : {}),
			...(pattern.category ? { category: pattern.category } : {}),
		};
		if (pattern.total >= REVIEW_KNOWLEDGE_STEWARD_MIN_PATTERN_OCCURRENCES
			&& falsePositives >= REVIEW_FEEDBACK_MIN_DISMISSALS
			&& falsePositiveRate >= REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD) {
			add({
				id: `false-positive-${pattern.id}`,
				kind: 'knowledge',
				priority: falsePositiveRate >= 0.4 ? 'high' : 'medium',
				title: 'Document false-positive review pattern',
				rationale: 'The aggregate pattern has repeated false-positive dismissals; human review is required before documenting or suppressing it.',
				target,
				evidence: {
					total: pattern.total,
					falsePositives,
					falsePositiveRate: roundRate(falsePositiveRate),
				},
				validation: 'manual_review',
			});
			continue;
		}
		if (pattern.total >= REVIEW_KNOWLEDGE_STEWARD_MIN_PATTERN_OCCURRENCES
			&& recurring >= REVIEW_FEEDBACK_MIN_RECURRING
			&& (outcomes === 0 || resolutionRate < 0.5)) {
			add({
				id: `recurring-${pattern.id}`,
				kind: pattern.fileGlob ? 'rule' : 'knowledge',
				priority: recurring >= 5 || resolutionRate < 0.25 ? 'high' : 'medium',
				title: pattern.fileGlob ? 'Add file-scoped review rule' : 'Document recurring review pattern',
				rationale: 'The aggregate pattern recurs without enough resolutions; propose reusable guidance only after benchmark validation and explicit approval.',
				target,
				evidence: {
					total: pattern.total,
					recurring,
					resolved,
					resolutionRate: roundRate(resolutionRate),
				},
				validation: 'benchmark',
			});
		}
	}
	if (ciFeedback.failedFindings >= REVIEW_FEEDBACK_MIN_CI_FAILURES
		&& (ciFeedback.manualReview >= 1 || ciFeedback.recoveryRate < 0.5)) {
		add({
			id: 'review-remediation-before-knowledge',
			kind: 'manual_review',
			priority: ciFeedback.manualReview >= 2 || ciFeedback.recoveryRate < 0.25 ? 'high' : 'medium',
			title: 'Review remediation failures before knowledge updates',
			rationale: 'Repeated CI remediation failures require manual inspection before any knowledge or rule change.',
			target: {},
			evidence: {
				failedFindings: ciFeedback.failedFindings,
				manualReview: ciFeedback.manualReview,
				recoveryRate: roundRate(ciFeedback.recoveryRate),
			},
			validation: 'manual_review',
		});
	}
	const sorted = recommendations.sort((left, right) => priorityWeight(left.priority) - priorityWeight(right.priority) || left.id.localeCompare(right.id));
	const visible = sorted.slice(0, REVIEW_KNOWLEDGE_STEWARD_MAX_RECOMMENDATIONS);
	const hasBenchmarkConfiguration = sorted.some(item => item.kind !== 'manual_review' && item.validation === 'benchmark');
	const hasKnowledgeRecommendation = sorted.some(item => item.kind !== 'manual_review');
	const hasManualReview = sorted.some(item => item.kind === 'manual_review' || item.validation === 'manual_review');
	const requiresApproval = sorted.length > 0;
	return {
		status: hasBenchmarkConfiguration ? 'approval_required' : hasManualReview || hasKnowledgeRecommendation ? 'manual_review' : 'none',
		requiresApproval,
		dryRun: true,
		validation: hasBenchmarkConfiguration && hasManualReview
			? 'benchmark_and_manual_review'
			: hasBenchmarkConfiguration ? 'benchmark' : hasManualReview ? 'manual_review' : 'none',
		metrics: { lifecycle, benchmarks, ciFeedback, patterns },
		recommendations: visible,
		omittedRecommendations: sorted.length - visible.length,
		approval: {
			required: requiresApproval,
			knowledgeBaseChange: false,
			rulesChange: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

export function formatReviewKnowledgeStewardSummary(plan: ReviewKnowledgeStewardPlan): string {
	const lines = [
		'## Agentic Knowledge Steward',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Aggregate evidence',
		'',
		`- Lifecycle: ${plan.metrics.lifecycle.totalFindings} findings | ${plan.metrics.lifecycle.dismissedFalsePositives} false-positive dismissals | ${plan.metrics.lifecycle.recurring} recurring | ${plan.metrics.lifecycle.resolved} resolved`,
		`- CI feedback: ${plan.metrics.ciFeedback.failedFindings} failed | ${plan.metrics.ciFeedback.manualReview} manual review | ${formatPercent(plan.metrics.ciFeedback.recoveryRate)} recovery`,
		`- Patterns: ${plan.metrics.patterns.length} | Benchmarks: ${plan.metrics.benchmarks.length}`,
	];
	for (const pattern of plan.metrics.patterns) {
		lines.push(`- Pattern ${escapeText(pattern.id)}: ${pattern.total} total | ${pattern.recurring ?? 0} recurring | ${pattern.resolved ?? 0} resolved | ${pattern.falsePositives ?? 0} false positives`);
	}
	if (plan.recommendations.length > 0) {
		lines.push('', '### Recommendations', '');
		for (const recommendation of plan.recommendations) {
			lines.push(`- **${escapeText(recommendation.title)}** (\`${recommendation.kind}\`, ${recommendation.priority}): ${escapeText(recommendation.rationale)}`);
			lines.push(`  Target: ${formatTarget(recommendation.target)}`);
			lines.push(`  Evidence: \`${escapeText(JSON.stringify(recommendation.evidence))}\` | Validation: \`${recommendation.validation}\``);
		}
	}
	if (plan.omittedRecommendations > 0) {
		lines.push(`**Omitted recommendations:** ${plan.omittedRecommendations}`);
	}
	lines.push('', '### Approval boundary', '');
	lines.push('- Knowledge base change: no');
	lines.push('- Rules change: no');
	lines.push('- Configuration change: no');
	lines.push('- Push or deploy: no');
	lines.push('', 'Read-only knowledge plan: no knowledge base, rules, profile, prompt, skill, model, or other configuration was changed. Explicit approval and the required validation are still required.');
	return lines.join('\n');
}

function normalizePatterns(signals: readonly ReviewKnowledgePatternSignal[] | undefined): ReviewKnowledgePatternSignal[] {
	if (!Array.isArray(signals)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: ReviewKnowledgePatternSignal[] = [];
	for (const signal of signals.slice(0, REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS)) {
		if (!signal || typeof signal.id !== 'string' || !REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(signal.id) || ids.has(signal.id)) {
			continue;
		}
		const total = nonNegativeInteger(signal.total);
		const recurring = nonNegativeInteger(signal.recurring);
		const resolved = nonNegativeInteger(signal.resolved);
		const falsePositives = nonNegativeInteger(signal.falsePositives);
		if (total < 1 || recurring > total || resolved > total || falsePositives > total) {
			continue;
		}
		const fileGlob = normalizeText(signal.fileGlob);
		const category = normalizeText(signal.category);
		ids.add(signal.id);
		normalized.push({
			id: signal.id,
			...(fileGlob ? { fileGlob } : {}),
			...(category ? { category } : {}),
			total,
			recurring,
			resolved,
			falsePositives,
		});
	}
	return normalized;
}

function normalizeExistingIds(signals: readonly string[] | undefined): Set<string> {
	if (!Array.isArray(signals)) {
		return new Set();
	}
	return new Set(signals.slice(0, REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS)
		.filter((id): id is string => typeof id === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)));
}

function normalizeText(value: string | undefined): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const text = value.trim();
	return text && text.length <= 120 && !/[\r\n]/.test(text) ? text : undefined;
}

function nonNegativeInteger(value: number | undefined): number {
	return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function roundRate(value: number): number {
	return Math.round(value * 1000) / 1000;
}

function formatPercent(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function priorityWeight(priority: ReviewFeedbackPriority): number {
	return priority === 'high' ? 0 : priority === 'medium' ? 1 : 2;
}

function formatTarget(target: ReviewKnowledgeTarget): string {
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
