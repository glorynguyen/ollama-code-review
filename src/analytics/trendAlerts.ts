import type { ReviewScore } from '../reviewScore';

export const DEFAULT_REVIEW_TREND_WINDOW_DAYS = 7;
export const DEFAULT_REVIEW_TREND_DROP_PERCENT = 20;
export const DEFAULT_REVIEW_TREND_MIN_SAMPLES = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SPARKLINE_POINTS = 50;

export interface ReviewTrendOptions {
	windowDays?: number;
	dropPercent?: number;
	minSamples?: number;
	now?: Date;
}

export interface ReviewTrendPoint {
	timestamp: string;
	score: number;
}

export interface ReviewTrendAlert {
	repo: string;
	branch: string;
	timestamp: string;
	currentScore: number;
	baselineAverage: number;
	dropPercent: number;
	thresholdPercent: number;
	windowDays: number;
	sampleSize: number;
}

export interface ReviewTrendAnalysis {
	baselineAverage?: number;
	alert?: ReviewTrendAlert;
}

export function analyzeReviewTrend(
	scores: readonly ReviewScore[],
	currentScore: ReviewScore,
	options: ReviewTrendOptions = {},
): ReviewTrendAnalysis {
	const windowDays = positiveNumber(options.windowDays, DEFAULT_REVIEW_TREND_WINDOW_DAYS);
	const thresholdPercent = nonNegativeNumber(options.dropPercent, DEFAULT_REVIEW_TREND_DROP_PERCENT);
	const minSamples = positiveInteger(options.minSamples, DEFAULT_REVIEW_TREND_MIN_SAMPLES);
	const reference = options.now ?? new Date(currentScore.timestamp);
	const referenceMs = reference.getTime();
	if (!Number.isFinite(referenceMs)) {
		return {};
	}
	const previous = scores.filter(score => {
		const timestamp = new Date(score.timestamp).getTime();
		return score.id !== currentScore.id
			&& score.repo === currentScore.repo
			&& score.branch === currentScore.branch
			&& Number.isFinite(timestamp)
			&& timestamp < referenceMs
			&& timestamp >= referenceMs - windowDays * DAY_MS
			&& Number.isFinite(score.score);
	});
	const rawBaselineAverage = previous.length > 0
		? previous.reduce((sum, score) => sum + score.score, 0) / previous.length
		: undefined;
	const baselineAverage = rawBaselineAverage === undefined ? undefined : roundToOneDecimal(rawBaselineAverage);
	if (previous.length < minSamples || rawBaselineAverage === undefined || baselineAverage === undefined || rawBaselineAverage <= 0) {
		return { baselineAverage };
	}
	const dropPercent = ((rawBaselineAverage - currentScore.score) / rawBaselineAverage) * 100;
	if (!Number.isFinite(dropPercent) || dropPercent <= thresholdPercent) {
		return { baselineAverage };
	}
	return {
		baselineAverage,
		alert: {
			repo: currentScore.repo,
			branch: currentScore.branch,
			timestamp: currentScore.timestamp,
			currentScore: currentScore.score,
			baselineAverage,
			dropPercent: roundToOneDecimal(dropPercent),
			thresholdPercent,
			windowDays,
			sampleSize: previous.length,
		},
	};
}

export function getReviewTrendPoints(
	scores: readonly ReviewScore[],
	options: Pick<ReviewTrendOptions, 'windowDays' | 'now'> = {},
): ReviewTrendPoint[] {
	const windowDays = positiveNumber(options.windowDays, DEFAULT_REVIEW_TREND_WINDOW_DAYS);
	const referenceMs = (options.now ?? new Date()).getTime();
	if (!Number.isFinite(referenceMs)) {
		return [];
	}
	return scores
		.filter(score => {
			const timestamp = new Date(score.timestamp).getTime();
			return Number.isFinite(timestamp)
				&& Number.isFinite(score.score)
				&& timestamp <= referenceMs
				&& timestamp >= referenceMs - windowDays * DAY_MS;
		})
		.sort((left, right) => left.timestamp.localeCompare(right.timestamp))
		.slice(-MAX_SPARKLINE_POINTS)
		.map(score => ({ timestamp: score.timestamp, score: score.score }));
}

export function renderReviewTrendSparkline(points: readonly ReviewTrendPoint[]): string {
	if (points.length === 0) {
		return '<span class="trend-empty">No 7-day trend data</span>';
	}
	const width = 240;
	const height = 64;
	const padding = 4;
	const coordinates = points.map((point, index) => {
		const score = Math.max(0, Math.min(100, Number.isFinite(point.score) ? point.score : 0));
		const x = points.length === 1
			? width / 2
			: padding + index * (width - padding * 2) / (points.length - 1);
		const y = height - padding - score / 100 * (height - padding * 2);
		return { x, y };
	});
	const polyline = coordinates.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
	const circles = coordinates.map(point => `<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="2.5" />`).join('');
	return `<svg class="review-trend-sparkline" viewBox="0 0 ${width} ${height}" role="img" aria-label="Review score trend"><title>Review score trend</title><polyline points="${polyline}" fill="none" stroke="currentColor" stroke-width="2" />${circles}</svg>`;
}

export function formatReviewTrendAlert(alert: ReviewTrendAlert): string {
	const source = alert.repo && alert.branch && alert.branch !== 'unknown' ? ` [${alert.repo}/${alert.branch}]` : '';
	return `Review quality dropped ${alert.dropPercent.toFixed(1)}% vs the ${alert.windowDays}-day average${source}: ${formatScore(alert.baselineAverage)}/100 → ${formatScore(alert.currentScore)}/100 (${alert.sampleSize} prior reviews).`;
}

function positiveNumber(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeNumber(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function positiveInteger(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}

function roundToOneDecimal(value: number): number {
	return Math.round(value * 10) / 10;
}

function formatScore(value: number): string {
	return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
