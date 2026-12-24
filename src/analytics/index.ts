/**
 * F-011: Review History & Analytics — Barrel exports
 */

export {
	parseIssueCategories,
	extractFilesFromDiff,
	computeAnalytics,
	exportAsCSV,
	exportAsJSON,
	type AnalyticsSummary,
} from './tracker';

export {
	analyzeReviewTrend,
	getReviewTrendPoints,
	renderReviewTrendSparkline,
	formatReviewTrendAlert,
	DEFAULT_REVIEW_TREND_WINDOW_DAYS,
	DEFAULT_REVIEW_TREND_DROP_PERCENT,
	DEFAULT_REVIEW_TREND_MIN_SAMPLES,
	type ReviewTrendOptions,
	type ReviewTrendPoint,
	type ReviewTrendAlert,
	type ReviewTrendAnalysis,
} from './trendAlerts';
export { AnalyticsDashboardPanel } from './dashboard';
export { renderObservabilityDashboardHtml } from './observabilityHtml';
