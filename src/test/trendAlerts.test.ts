import * as assert from 'assert';
import type { ReviewScore } from '../reviewScore';
import {
	analyzeReviewTrend,
	formatReviewTrendAlert,
	getReviewTrendPoints,
	renderReviewTrendSparkline,
} from '../analytics/trendAlerts';

function makeScore(
	id: string,
	score: number,
	timestamp: string,
	overrides: Partial<ReviewScore> = {},
): ReviewScore {
	return {
		id,
		timestamp,
		repo: 'repo-a',
		branch: 'main',
		model: 'model-a',
		profile: 'general',
		score,
		correctness: score,
		security: score,
		maintainability: score,
		performance: score,
		findingCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
		...overrides,
	};
}

suite('Review Trend Alerts Test Suite', () => {
	test('computes a rolling baseline from prior reviews in the same context', () => {
		const current = makeScore('current', 50, '2026-01-08T00:00:00.000Z');
		const scores = [
			current,
			makeScore('recent-a', 80, '2026-01-07T00:00:00.000Z'),
			makeScore('recent-b', 100, '2026-01-06T00:00:00.000Z'),
			makeScore('old', 100, '2025-12-01T00:00:00.000Z'),
			makeScore('other-repo', 0, '2026-01-07T00:00:00.000Z', { repo: 'repo-b' }),
			makeScore('other-branch', 0, '2026-01-07T00:00:00.000Z', { branch: 'dev' }),
		];
		const result = analyzeReviewTrend(scores, current);
		assert.strictEqual(result.baselineAverage, 90);
		assert.strictEqual(result.alert?.dropPercent, 44.4);
		assert.strictEqual(result.alert?.sampleSize, 2);
		assert.strictEqual(result.alert?.thresholdPercent, 20);
		assert.strictEqual(result.alert?.currentScore, 50);
	});

	test('does not alert at the threshold or with insufficient history', () => {
		const current = makeScore('current', 80, '2026-01-08T00:00:00.000Z');
		const atThreshold = analyzeReviewTrend([
			current,
			makeScore('prior-a', 100, '2026-01-07T00:00:00.000Z'),
			makeScore('prior-b', 100, '2026-01-06T00:00:00.000Z'),
		], current);
		assert.strictEqual(atThreshold.alert, undefined);

		const insufficient = analyzeReviewTrend([
			current,
			makeScore('prior', 100, '2026-01-07T00:00:00.000Z'),
		], current);
		assert.strictEqual(insufficient.alert, undefined);
		assert.strictEqual(insufficient.baselineAverage, 100);
	});

	test('honors custom window and minimum sample options', () => {
		const current = makeScore('current', 50, '2026-01-08T00:00:00.000Z');
		const result = analyzeReviewTrend([
			current,
			makeScore('prior', 100, '2026-01-07T12:00:00.000Z'),
			makeScore('too-old', 100, '2026-01-06T00:00:00.000Z'),
		], current, { windowDays: 1, minSamples: 1, dropPercent: 40 });
		assert.strictEqual(result.alert?.sampleSize, 1);
		assert.strictEqual(result.alert?.dropPercent, 50);
		assert.strictEqual(result.alert?.windowDays, 1);
	});

	test('returns trend points in chronological order and excludes future scores', () => {
		const points = getReviewTrendPoints([
			makeScore('future', 100, '2026-01-09T00:00:00.000Z'),
			makeScore('old', 100, '2025-12-01T00:00:00.000Z'),
			makeScore('second', 80, '2026-01-07T00:00:00.000Z'),
			makeScore('first', 60, '2026-01-06T00:00:00.000Z'),
		], { now: new Date('2026-01-08T00:00:00.000Z') });
		assert.deepStrictEqual(points.map(point => point.score), [60, 80]);
	});

	test('renders an accessible sparkline and formats alert evidence', () => {
		const svg = renderReviewTrendSparkline([
			{ timestamp: '2026-01-06T00:00:00.000Z', score: 60 },
			{ timestamp: '2026-01-07T00:00:00.000Z', score: 80 },
		]);
		assert.match(svg, /<svg/);
		assert.match(svg, /role="img"/);
		assert.match(svg, /<polyline/);
		assert.match(renderReviewTrendSparkline([]), /No 7-day trend data/);
		const alert = analyzeReviewTrend([
			makeScore('current', 50, '2026-01-08T00:00:00.000Z'),
			makeScore('prior-a', 100, '2026-01-07T00:00:00.000Z'),
			makeScore('prior-b', 100, '2026-01-06T00:00:00.000Z'),
		], makeScore('current', 50, '2026-01-08T00:00:00.000Z')).alert;
		assert.ok(alert);
		assert.match(formatReviewTrendAlert(alert), /50\.0%.*repo-a\/main/);
	});
});
