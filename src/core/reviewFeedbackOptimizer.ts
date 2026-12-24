import type { BenchmarkSummary } from '../benchmark/metrics';
import type { FindingLifecycleResult } from '../reviewFindings/lifecycle';
import type { CiRemediationFeedback } from './ciRemediationFeedback';

export const REVIEW_FEEDBACK_MAX_BENCHMARKS = 20;
export const REVIEW_FEEDBACK_MIN_BENCHMARK_CASES = 3;
export const REVIEW_FEEDBACK_MIN_EXPECTED = 3;
export const REVIEW_FEEDBACK_MIN_DISMISSALS = 3;
export const REVIEW_FEEDBACK_MIN_RECURRING = 3;
export const REVIEW_FEEDBACK_MIN_CI_FAILURES = 2;
export const REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD = 0.25;
export const REVIEW_FEEDBACK_RECALL_THRESHOLD = 0.7;
export const REVIEW_FEEDBACK_ANCHOR_THRESHOLD = 0.8;

export interface ReviewLifecycleSignal {
	totalFindings?: number;
	dismissedFalsePositives?: number;
	acceptedRisk?: number;
	recurring?: number;
	resolved?: number;
}

export interface ReviewBenchmarkSignal {
	model?: string;
	totalCases: number;
	totalExpected: number;
	recall: number;
	falsePositiveRate: number;
	anchorAccuracy: number;
	averageScore: number;
}

export interface ReviewCiFeedbackSignal {
	failedFindings: number;
	manualReview: number;
	retryRecommended: number;
	recoveredFindings: number;
	recoveryRate: number;
}

export interface ReviewFeedbackOptimizationInput {
	lifecycle?: ReviewLifecycleSignal;
	benchmarks?: readonly ReviewBenchmarkSignal[];
	ciFeedback?: Partial<ReviewCiFeedbackSignal>;
	currentProfile?: string;
	currentModel?: string;
}

export type ReviewFeedbackRecommendationKind = 'tune_profile' | 'tune_prompt' | 'select_model' | 'manual_review';
export type ReviewFeedbackPriority = 'high' | 'medium' | 'low';
export type ReviewFeedbackValidation = 'benchmark' | 'manual_review' | 'benchmark_and_manual_review' | 'none';

export interface ReviewFeedbackRecommendation {
	id: string;
	kind: ReviewFeedbackRecommendationKind;
	priority: ReviewFeedbackPriority;
	title: string;
	rationale: string;
	evidence: Record<string, string | number>;
	target?: { model: string };
	validation: 'benchmark' | 'manual_review';
}

export interface ReviewFeedbackOptimizationPlan {
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	validation: ReviewFeedbackValidation;
	metrics: {
		lifecycle: Required<ReviewLifecycleSignal>;
		benchmarks: ReviewBenchmarkSignal[];
		ciFeedback: ReviewCiFeedbackSignal;
	};
	recommendations: ReviewFeedbackRecommendation[];
}

export function buildReviewFeedbackOptimization(
	input: ReviewFeedbackOptimizationInput = {},
): ReviewFeedbackOptimizationPlan {
	const lifecycle = normalizeLifecycle(input.lifecycle);
	const benchmarks = normalizeBenchmarks(input.benchmarks);
	const ciFeedback = normalizeCiFeedback(input.ciFeedback);
	const recommendations: ReviewFeedbackRecommendation[] = [];
	const ids = new Set<string>();
	const add = (recommendation: ReviewFeedbackRecommendation): void => {
		if (!ids.has(recommendation.id)) {
			ids.add(recommendation.id);
			recommendations.push(recommendation);
		}
	};
	const eligibleBenchmarks = benchmarks.filter(item => item.totalCases >= REVIEW_FEEDBACK_MIN_BENCHMARK_CASES);
	const lifecycleRate = lifecycle.totalFindings > 0
		? lifecycle.dismissedFalsePositives / lifecycle.totalFindings
		: 0;
	const noisyBenchmark = eligibleBenchmarks.find(item => item.falsePositiveRate >= REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD);
	if ((lifecycle.dismissedFalsePositives >= REVIEW_FEEDBACK_MIN_DISMISSALS && lifecycleRate >= REVIEW_FEEDBACK_FALSE_POSITIVE_THRESHOLD) || noisyBenchmark) {
		const rate = noisyBenchmark?.falsePositiveRate ?? lifecycleRate;
		add({
			id: 'reduce-false-positives',
			kind: 'tune_prompt',
			priority: rate >= 0.4 ? 'high' : 'medium',
			title: 'Reduce review noise',
			rationale: 'False-positive signals exceed the threshold; review prompt and profile guidance before changing models.',
			evidence: {
				dismissedFalsePositives: lifecycle.dismissedFalsePositives,
				lifecycleFalsePositiveRate: roundRate(lifecycleRate),
				...(noisyBenchmark ? {
					benchmarkFalsePositiveRate: roundRate(noisyBenchmark.falsePositiveRate),
					...(noisyBenchmark.model ? { benchmarkModel: noisyBenchmark.model } : {}),
				} : {}),
			},
			validation: 'benchmark',
		});
	}
	const lowRecall = eligibleBenchmarks.find(item => item.totalExpected >= REVIEW_FEEDBACK_MIN_EXPECTED
		&& item.recall < REVIEW_FEEDBACK_RECALL_THRESHOLD);
	if (lowRecall) {
		add({
			id: `improve-recall-${lowRecall.model ?? 'unknown'}`,
			kind: 'tune_profile',
			priority: lowRecall.recall < 0.5 ? 'high' : 'medium',
			title: 'Improve finding recall',
			rationale: 'Benchmark recall is below the threshold; review profile coverage and review depth.',
			evidence: {
				model: lowRecall.model ?? 'unknown',
				totalExpected: lowRecall.totalExpected,
				recall: roundRate(lowRecall.recall),
				...(input.currentProfile ? { currentProfile: input.currentProfile } : {}),
			},
			validation: 'benchmark',
		});
	}
	const poorAnchors = eligibleBenchmarks.find(item => item.anchorAccuracy < REVIEW_FEEDBACK_ANCHOR_THRESHOLD);
	if (poorAnchors) {
		add({
			id: `improve-anchors-${poorAnchors.model ?? 'unknown'}`,
			kind: 'tune_prompt',
			priority: 'medium',
			title: 'Improve finding anchors',
			rationale: 'Anchor accuracy is below the threshold; require precise file and line evidence in review output.',
			evidence: {
				model: poorAnchors.model ?? 'unknown',
				anchorAccuracy: roundRate(poorAnchors.anchorAccuracy),
			},
			validation: 'benchmark',
		});
	}
	const lifecycleOutcomes = lifecycle.recurring + lifecycle.resolved;
	if (lifecycle.recurring >= REVIEW_FEEDBACK_MIN_RECURRING
		&& (lifecycleOutcomes === 0 || lifecycle.resolved / lifecycleOutcomes < 0.5)) {
		add({
			id: 'address-recurring-findings',
			kind: 'tune_profile',
			priority: 'medium',
			title: 'Address recurring review patterns',
			rationale: 'Recurring findings are not being resolved often enough; review profile focus and suppression guidance.',
			evidence: {
				recurring: lifecycle.recurring,
				resolved: lifecycle.resolved,
				...(input.currentProfile ? { currentProfile: input.currentProfile } : {}),
			},
			validation: 'benchmark',
		});
	}
	if (ciFeedback.failedFindings >= REVIEW_FEEDBACK_MIN_CI_FAILURES
		&& (ciFeedback.manualReview >= 1 || ciFeedback.recoveryRate < 0.5)) {
		add({
			id: 'review-remediation-failures',
			kind: 'manual_review',
			priority: ciFeedback.manualReview >= 2 || ciFeedback.recoveryRate < 0.25 ? 'high' : 'medium',
			title: 'Review repeated remediation failures',
			rationale: 'CI feedback shows repeated failures or low recovery; inspect evidence manually before changing review configuration.',
			evidence: {
				failedFindings: ciFeedback.failedFindings,
				manualReview: ciFeedback.manualReview,
				recoveryRate: roundRate(ciFeedback.recoveryRate),
			},
			validation: 'manual_review',
		});
	}
	if (input.currentModel) {
		const current = eligibleBenchmarks.find(item => item.model === input.currentModel);
		const candidates = eligibleBenchmarks
			.filter(item => item.model !== input.currentModel && item.model)
			.sort((left, right) => right.averageScore - left.averageScore || right.recall - left.recall);
		const best = candidates[0];
		if (current && best && best.averageScore >= current.averageScore + 0.1 && best.recall >= current.recall && best.model) {
			add({
				id: `select-model-${best.model}`,
				kind: 'select_model',
				priority: 'medium',
				title: 'Consider a stronger review model',
				rationale: 'Another evaluated model has a meaningful score advantage without lower recall; validate before switching.',
				evidence: {
					currentModel: current.model ?? input.currentModel,
					currentScore: roundRate(current.averageScore),
					candidateModel: best.model,
					candidateScore: roundRate(best.averageScore),
					candidateRecall: roundRate(best.recall),
				},
				target: { model: best.model },
				validation: 'benchmark',
			});
		}
	}
	const sorted = recommendations
		.sort((left, right) => priorityWeight(left.priority) - priorityWeight(right.priority) || left.id.localeCompare(right.id))
		.slice(0, 5);
	const hasConfigurationRecommendation = sorted.some(item => item.kind !== 'manual_review');
	const hasManualRecommendation = sorted.some(item => item.kind === 'manual_review');
	return {
		status: hasConfigurationRecommendation ? 'approval_required' : sorted.length > 0 ? 'manual_review' : 'none',
		requiresApproval: sorted.length > 0,
		validation: hasConfigurationRecommendation && hasManualRecommendation
			? 'benchmark_and_manual_review'
			: hasConfigurationRecommendation
				? 'benchmark'
				: hasManualRecommendation ? 'manual_review' : 'none',
		metrics: { lifecycle, benchmarks, ciFeedback },
		recommendations: sorted,
	};
}

export function formatReviewFeedbackOptimizationSummary(plan: ReviewFeedbackOptimizationPlan): string {
	const lines = [
		'## Agentic Review Feedback Optimization',
		'',
		`**Status:** ${plan.status}`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Aggregate evidence',
		'',
		`- Lifecycle: ${plan.metrics.lifecycle.totalFindings} findings | ${plan.metrics.lifecycle.dismissedFalsePositives} false-positive dismissals | ${plan.metrics.lifecycle.recurring} recurring | ${plan.metrics.lifecycle.resolved} resolved`,
		`- CI feedback: ${plan.metrics.ciFeedback.failedFindings} failed | ${plan.metrics.ciFeedback.manualReview} manual review | ${formatPercent(plan.metrics.ciFeedback.recoveryRate)} recovery`,
	];
	for (const benchmark of plan.metrics.benchmarks) {
		lines.push(`- Benchmark ${escapeText(benchmark.model ?? 'unknown')}: ${benchmark.totalCases} cases | recall ${formatPercent(benchmark.recall)} | false positives ${formatPercent(benchmark.falsePositiveRate)} | anchors ${formatPercent(benchmark.anchorAccuracy)}`);
	}
	if (plan.recommendations.length > 0) {
		lines.push('', '### Recommendations', '');
		for (const recommendation of plan.recommendations) {
			lines.push(`- **${escapeText(recommendation.title)}** (\`${recommendation.kind}\`, ${recommendation.priority}): ${escapeText(recommendation.rationale)}`);
			lines.push(`  Evidence: \`${escapeText(JSON.stringify(recommendation.evidence))}\` | Validation: \`${recommendation.validation}\``);
			if (recommendation.target) {
				lines.push(`  Target model: \`${escapeText(recommendation.target.model)}\``);
			}
		}
	}
	lines.push('', 'Read-only plan: no profile, prompt, skill, model, or other configuration was changed. Apply any recommendation only after explicit approval and the required validation.');
	return lines.join('\n');
}

export function toReviewBenchmarkSignal(summary: BenchmarkSummary): ReviewBenchmarkSignal {
	return {
		...(summary.model ? { model: summary.model } : {}),
		totalCases: summary.totalCases,
		totalExpected: summary.totalExpected,
		recall: summary.recall,
		falsePositiveRate: summary.falsePositiveRate,
		anchorAccuracy: summary.anchorAccuracy,
		averageScore: summary.averageScore,
	};
}

export function toReviewCiFeedbackSignal(feedback: CiRemediationFeedback): ReviewCiFeedbackSignal {
	return {
		failedFindings: feedback.failedFindings,
		manualReview: feedback.manualReview,
		retryRecommended: feedback.retryRecommended,
		recoveredFindings: feedback.recoveredFindings,
		recoveryRate: feedback.recoveryRate,
	};
}

export function toLifecycleFeedbackSignal(result: FindingLifecycleResult): Required<ReviewLifecycleSignal> {
	const records = Object.values(result.state.records);
	return {
		totalFindings: records.length,
		dismissedFalsePositives: records.filter(record => record.status === 'suppressed' && record.dismissReason === 'false-positive').length,
		acceptedRisk: records.filter(record => record.status === 'suppressed' && record.dismissReason === 'accepted-risk').length,
		recurring: result.recurringCount,
		resolved: result.resolvedCount,
	};
}

export function normalizeLifecycle(signal: ReviewLifecycleSignal | undefined): Required<ReviewLifecycleSignal> {
	const dismissedFalsePositives = nonNegativeInteger(signal?.dismissedFalsePositives);
	const acceptedRisk = nonNegativeInteger(signal?.acceptedRisk);
	const recurring = nonNegativeInteger(signal?.recurring);
	const resolved = nonNegativeInteger(signal?.resolved);
	return {
		totalFindings: Math.max(nonNegativeInteger(signal?.totalFindings), dismissedFalsePositives + acceptedRisk),
		dismissedFalsePositives,
		acceptedRisk,
		recurring,
		resolved,
	};
}

export function normalizeBenchmarks(signals: readonly ReviewBenchmarkSignal[] | undefined): ReviewBenchmarkSignal[] {
	if (!Array.isArray(signals)) {
		return [];
	}
	return signals.slice(0, REVIEW_FEEDBACK_MAX_BENCHMARKS).filter(signal => signal && Number.isFinite(signal.totalCases) && signal.totalCases > 0
		&& Number.isFinite(signal.totalExpected) && signal.totalExpected >= 0
		&& isUnitInterval(signal.recall) && isUnitInterval(signal.falsePositiveRate)
		&& isUnitInterval(signal.anchorAccuracy) && isUnitInterval(signal.averageScore))
		.map(signal => ({
			...(signal.model ? { model: String(signal.model) } : {}),
			totalCases: Math.floor(signal.totalCases),
			totalExpected: Math.floor(signal.totalExpected),
			recall: signal.recall,
			falsePositiveRate: signal.falsePositiveRate,
			anchorAccuracy: signal.anchorAccuracy,
			averageScore: signal.averageScore,
		}));
}

export function normalizeCiFeedback(signal: Partial<ReviewCiFeedbackSignal> | undefined): ReviewCiFeedbackSignal {
	const recoveryRate = signal?.recoveryRate;
	return {
		failedFindings: nonNegativeInteger(signal?.failedFindings),
		manualReview: nonNegativeInteger(signal?.manualReview),
		retryRecommended: nonNegativeInteger(signal?.retryRecommended),
		recoveredFindings: nonNegativeInteger(signal?.recoveredFindings),
		recoveryRate: recoveryRate !== undefined && isUnitInterval(recoveryRate) ? recoveryRate : 0,
	};
}

function nonNegativeInteger(value: number | undefined): number {
	return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function isUnitInterval(value: number): boolean {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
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

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
