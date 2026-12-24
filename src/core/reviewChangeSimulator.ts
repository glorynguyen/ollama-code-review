import type { BenchmarkSummary } from '../benchmark/metrics';
import {
	toReviewBenchmarkSignal,
	type ReviewBenchmarkSignal,
} from './reviewFeedbackOptimizer';

export const REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES = 10;
export const REVIEW_CHANGE_SIMULATOR_MAX_SIMULATIONS = 5;
export const REVIEW_CHANGE_SIMULATOR_MIN_BENCHMARK_CASES = 3;
export const REVIEW_CHANGE_SIMULATOR_MIN_EXPECTED = 3;
export const REVIEW_CHANGE_SIMULATOR_MIN_SCORE_GAIN = 0.05;
export const REVIEW_CHANGE_SIMULATOR_MAX_FALSE_POSITIVE_INCREASE = 0.05;
export const REVIEW_CHANGE_SIMULATOR_MAX_ANCHOR_ACCURACY_REGRESSION = 0.05;
export const REVIEW_CHANGE_SIMULATOR_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const DELTA_EPSILON = 1e-9;

export interface ReviewChangeTarget {
	profile?: string;
	model?: string;
	promptVariant?: string;
}

export interface ReviewChangeSignal extends ReviewBenchmarkSignal {
	profile?: string;
	promptVariant?: string;
}

export interface ReviewChangeCandidate extends ReviewChangeSignal {
	id: string;
}

export interface ReviewChangeSimulatorInput {
	baseline: ReviewChangeSignal;
	candidates?: readonly ReviewChangeCandidate[];
}

export interface ReviewChangeDelta {
	recall: number;
	falsePositiveRate: number;
	anchorAccuracy: number;
	averageScore: number;
}

export type ReviewChangeDecision = 'promote' | 'keep_baseline' | 'manual_review' | 'insufficient_evidence';
export type ReviewChangeRisk = 'low' | 'medium' | 'high';
export type ReviewChangeValidation = 'benchmark' | 'manual_review' | 'benchmark_and_manual_review' | 'none';

export interface ReviewChangeSnapshot {
	target: ReviewChangeTarget;
	metrics: ReviewBenchmarkSignal;
}

export interface ReviewChangeSimulation {
	id: string;
	target: ReviewChangeTarget;
	metrics: ReviewBenchmarkSignal;
	delta: ReviewChangeDelta;
	risk: ReviewChangeRisk;
	decision: ReviewChangeDecision;
	reasons: string[];
	validation: 'benchmark' | 'manual_review';
}

export interface ReviewChangeSimulationPlan {
	status: 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	validation: ReviewChangeValidation;
	baseline: ReviewChangeSnapshot;
	simulations: ReviewChangeSimulation[];
	recommendedCandidateId?: string;
	omittedCandidates: number;
}

export function buildReviewChangeSimulation(input: ReviewChangeSimulatorInput): ReviewChangeSimulationPlan {
	const rawCandidateCount = Array.isArray(input.candidates) ? input.candidates.length : 0;
	const baseline = normalizeSignal(input.baseline);
	const candidates = normalizeCandidates(input.candidates);
	const omittedCandidates = rawCandidateCount - candidates.length;
	if (!baseline) {
		return {
			status: 'manual_review',
			requiresApproval: true,
			validation: 'manual_review',
			baseline: emptySnapshot(),
			simulations: [],
			omittedCandidates: rawCandidateCount,
		};
	}
	const baselineSnapshot = toSnapshot(baseline);
	if (candidates.length === 0) {
		return {
			status: omittedCandidates > 0 ? 'manual_review' : 'none',
			requiresApproval: omittedCandidates > 0,
			validation: omittedCandidates > 0 ? 'manual_review' : 'none',
			baseline: baselineSnapshot,
			simulations: [],
			omittedCandidates,
		};
	}
	const simulations = candidates.map(candidate => simulateCandidate(baseline, candidate));
	simulations.sort(compareSimulations);
	const visible = simulations.slice(0, REVIEW_CHANGE_SIMULATOR_MAX_SIMULATIONS);
	const recommended = simulations.find(simulation => simulation.decision === 'promote');
	const hasPromotion = Boolean(recommended);
	const hasManualReview = simulations.some(simulation => simulation.decision === 'manual_review' || simulation.decision === 'insufficient_evidence');
	return {
		status: hasPromotion ? 'approval_required' : hasManualReview ? 'manual_review' : 'none',
		requiresApproval: hasPromotion || hasManualReview,
		validation: hasPromotion && hasManualReview
			? 'benchmark_and_manual_review'
			: hasPromotion
				? 'benchmark'
				: hasManualReview ? 'manual_review' : 'none',
		baseline: baselineSnapshot,
		simulations: visible,
		...(recommended ? { recommendedCandidateId: recommended.id } : {}),
		omittedCandidates: omittedCandidates + simulations.length - visible.length,
	};
}

export function formatReviewChangeSimulationSummary(plan: ReviewChangeSimulationPlan): string {
	const lines = [
		'## Agentic Review Change Simulator',
		'',
		`**Status:** ${plan.status}`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Validation:** ${plan.validation}`,
		'',
		'### Baseline',
		'',
		`- Target: ${formatTarget(plan.baseline.target)}`,
		`- ${plan.baseline.metrics.totalCases} cases | ${plan.baseline.metrics.totalExpected} expected | recall ${formatPercent(plan.baseline.metrics.recall)} | false positives ${formatPercent(plan.baseline.metrics.falsePositiveRate)} | anchors ${formatPercent(plan.baseline.metrics.anchorAccuracy)} | score ${formatPercent(plan.baseline.metrics.averageScore)}`,
	];
	if (plan.simulations.length > 0) {
		lines.push('', '### Simulations', '');
		for (const simulation of plan.simulations) {
			lines.push(`- **${escapeText(simulation.id)}** (\`${simulation.decision}\`, ${simulation.risk} risk)`);
			lines.push(`  Target: ${formatTarget(simulation.target)}`);
			lines.push(`  Delta: recall ${formatDelta(simulation.delta.recall)} | false positives ${formatDelta(simulation.delta.falsePositiveRate)} | anchors ${formatDelta(simulation.delta.anchorAccuracy)} | score ${formatDelta(simulation.delta.averageScore)}`);
			lines.push(`  Reasons: ${simulation.reasons.map(escapeText).join(' ')}`);
			lines.push(`  Validation: \`${simulation.validation}\``);
		}
	}
	if (plan.recommendedCandidateId) {
		lines.push('', `**Recommended candidate:** \`${escapeText(plan.recommendedCandidateId)}\``);
	}
	if (plan.omittedCandidates > 0) {
		lines.push(`**Omitted candidates:** ${plan.omittedCandidates}`);
	}
	lines.push('', 'Read-only simulation: no profile, prompt, skill, model, or other configuration was changed. Promotion is only a recommendation; explicit approval and the required validation are still required.');
	return lines.join('\n');
}

export function toReviewChangeSignal(summary: BenchmarkSummary, target: ReviewChangeTarget = {}): ReviewChangeSignal {
	return {
		...toReviewBenchmarkSignal(summary),
		...(target.profile ? { profile: target.profile } : {}),
		...(target.model ? { model: target.model } : {}),
		...(target.promptVariant ? { promptVariant: target.promptVariant } : {}),
	};
}

function simulateCandidate(baseline: ReviewChangeSignal, candidate: ReviewChangeCandidate): ReviewChangeSimulation {
	const target = targetFromSignal(candidate);
	const metrics = metricsFromSignal(candidate);
	const rawDelta = {
		recall: candidate.recall - baseline.recall,
		falsePositiveRate: candidate.falsePositiveRate - baseline.falsePositiveRate,
		anchorAccuracy: candidate.anchorAccuracy - baseline.anchorAccuracy,
		averageScore: candidate.averageScore - baseline.averageScore,
	};
	const delta = {
		recall: roundRate(rawDelta.recall),
		falsePositiveRate: roundRate(rawDelta.falsePositiveRate),
		anchorAccuracy: roundRate(rawDelta.anchorAccuracy),
		averageScore: roundRate(rawDelta.averageScore),
	};
	if (!hasMinimumEvidence(baseline) || !hasMinimumEvidence(candidate)) {
		return {
			id: candidate.id,
			target,
			metrics,
			delta,
			risk: 'high',
			decision: 'insufficient_evidence',
			reasons: ['Both baseline and candidate need at least 3 cases and 3 expected findings for a reliable comparison.'],
			validation: 'manual_review',
		};
	}
	const reasons: string[] = [];
	const recallRegression = roundRate(rawDelta.recall) < 0;
	const falsePositiveRegression = rawDelta.falsePositiveRate > REVIEW_CHANGE_SIMULATOR_MAX_FALSE_POSITIVE_INCREASE + DELTA_EPSILON;
	const anchorRegression = rawDelta.anchorAccuracy < -REVIEW_CHANGE_SIMULATOR_MAX_ANCHOR_ACCURACY_REGRESSION - DELTA_EPSILON;
	if (recallRegression || falsePositiveRegression || anchorRegression) {
		if (recallRegression) {
			reasons.push('Recall decreases compared with the baseline.');
		}
		if (falsePositiveRegression) {
			reasons.push('False-positive rate increases beyond the allowed tolerance.');
		}
		if (anchorRegression) {
			reasons.push('Anchor accuracy decreases beyond the allowed tolerance.');
		}
		return {
			id: candidate.id,
			target,
			metrics,
			delta,
			risk: 'high',
			decision: 'manual_review',
			reasons,
			validation: 'manual_review',
		};
	}
	if (rawDelta.averageScore < REVIEW_CHANGE_SIMULATOR_MIN_SCORE_GAIN - DELTA_EPSILON) {
		reasons.push(`Average score gain is below the ${REVIEW_CHANGE_SIMULATOR_MIN_SCORE_GAIN.toFixed(2)} promotion threshold.`);
		return {
			id: candidate.id,
			target,
			metrics,
			delta,
			risk: hasMinorRegression(rawDelta) ? 'medium' : 'low',
			decision: 'keep_baseline',
			reasons,
			validation: 'benchmark',
		};
	}
	return {
		id: candidate.id,
		target,
		metrics,
		delta,
		risk: 'low',
		decision: 'promote',
		reasons: [`Average score improves by ${formatDelta(delta.averageScore)} without material quality regression.`],
		validation: 'benchmark',
	};
}

function compareSimulations(left: ReviewChangeSimulation, right: ReviewChangeSimulation): number {
	return decisionWeight(left.decision) - decisionWeight(right.decision)
		|| right.delta.averageScore - left.delta.averageScore
		|| right.delta.recall - left.delta.recall
		|| left.id.localeCompare(right.id);
}

function decisionWeight(decision: ReviewChangeDecision): number {
	if (decision === 'promote') { return 0; }
	if (decision === 'manual_review') { return 1; }
	if (decision === 'insufficient_evidence') { return 2; }
	return 3;
}

function hasMinimumEvidence(signal: ReviewChangeSignal): boolean {
	return signal.totalCases >= REVIEW_CHANGE_SIMULATOR_MIN_BENCHMARK_CASES
		&& signal.totalExpected >= REVIEW_CHANGE_SIMULATOR_MIN_EXPECTED;
}

function hasMinorRegression(delta: ReviewChangeDelta): boolean {
	return delta.recall < 0 || delta.falsePositiveRate > 0 || delta.anchorAccuracy < 0 || delta.averageScore < 0;
}

function normalizeCandidates(candidates: readonly ReviewChangeCandidate[] | undefined): ReviewChangeCandidate[] {
	if (!Array.isArray(candidates)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: ReviewChangeCandidate[] = [];
	for (const candidate of candidates.slice(0, REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES)) {
		if (!candidate || typeof candidate.id !== 'string' || !REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(candidate.id) || ids.has(candidate.id)) {
			continue;
		}
		const signal = normalizeSignal(candidate);
		if (!signal) {
			continue;
		}
		ids.add(candidate.id);
		normalized.push({ id: candidate.id, ...signal });
	}
	return normalized;
}

function normalizeSignal(signal: ReviewChangeSignal | undefined): ReviewChangeSignal | undefined {
	if (!signal || !Number.isFinite(signal.totalCases) || signal.totalCases < 1
		|| !Number.isFinite(signal.totalExpected) || signal.totalExpected < 0
		|| !isUnitInterval(signal.recall) || !isUnitInterval(signal.falsePositiveRate)
		|| !isUnitInterval(signal.anchorAccuracy) || !isUnitInterval(signal.averageScore)) {
		return undefined;
	}
	const profile = normalizeText(signal.profile);
	const model = normalizeText(signal.model);
	const promptVariant = normalizeText(signal.promptVariant);
	return {
		...(profile ? { profile } : {}),
		...(model ? { model } : {}),
		...(promptVariant ? { promptVariant } : {}),
		totalCases: Math.floor(signal.totalCases),
		totalExpected: Math.floor(signal.totalExpected),
		recall: signal.recall,
		falsePositiveRate: signal.falsePositiveRate,
		anchorAccuracy: signal.anchorAccuracy,
		averageScore: signal.averageScore,
	};
}

function normalizeText(value: string | undefined): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const text = value.trim();
	return text && text.length <= 120 && !/[\r\n]/.test(text) ? text : undefined;
}

function toSnapshot(signal: ReviewChangeSignal): ReviewChangeSnapshot {
	return { target: targetFromSignal(signal), metrics: metricsFromSignal(signal) };
}

function emptySnapshot(): ReviewChangeSnapshot {
	return {
		target: {},
		metrics: {
			totalCases: 0,
			totalExpected: 0,
			recall: 0,
			falsePositiveRate: 0,
			anchorAccuracy: 0,
			averageScore: 0,
		},
	};
}

function targetFromSignal(signal: ReviewChangeSignal): ReviewChangeTarget {
	return {
		...(signal.profile ? { profile: signal.profile } : {}),
		...(signal.model ? { model: signal.model } : {}),
		...(signal.promptVariant ? { promptVariant: signal.promptVariant } : {}),
	};
}

function metricsFromSignal(signal: ReviewChangeSignal): ReviewBenchmarkSignal {
	return {
		...(signal.model ? { model: signal.model } : {}),
		totalCases: signal.totalCases,
		totalExpected: signal.totalExpected,
		recall: signal.recall,
		falsePositiveRate: signal.falsePositiveRate,
		anchorAccuracy: signal.anchorAccuracy,
		averageScore: signal.averageScore,
	};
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

function formatDelta(value: number): string {
	return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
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
