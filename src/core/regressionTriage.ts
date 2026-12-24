import type { AgentJob } from './agentJobs';
import {
	buildCiRemediationFeedback,
	type CiRemediationFailureStage,
	type CiRemediationFeedback,
} from './ciRemediationFeedback';

export const REGRESSION_TRIAGE_MAX_JOBS = 20;
export const DEFAULT_REGRESSION_TRIAGE_DROP_PERCENT = 20;

export interface RegressionTriageTrend {
	repo: string;
	branch: string;
	currentScore: number;
	baselineAverage: number;
	dropPercent: number;
	thresholdPercent?: number;
	windowDays?: number;
	sampleSize?: number;
}

export type RegressionTriageStatus = 'retry_with_approval' | 'manual_review' | 'monitor' | 'none';
export type RegressionTriagePriority = 'high' | 'medium' | 'low';

export interface RegressionTriageAction {
	findingId: string;
	jobId: string;
	recommendation: 'retry_with_approval' | 'manual_review';
	failureStage?: CiRemediationFailureStage;
	hypothesis: string;
	recommendedTool?: 'retry_agent_job';
}

export interface RegressionTriageHypothesis {
	source: 'review_trend' | 'ci_remediation';
	findingId?: string;
	statement: string;
}

export interface RegressionTriagePlan {
	status: RegressionTriageStatus;
	priority: RegressionTriagePriority;
	trend?: RegressionTriageTrend;
	trendRegression: boolean;
	feedback: CiRemediationFeedback;
	actions: RegressionTriageAction[];
	hypotheses: RegressionTriageHypothesis[];
}

export function buildRegressionTriagePlan(
	jobs: readonly AgentJob[],
	trend?: RegressionTriageTrend,
): RegressionTriagePlan {
	const feedback = buildCiRemediationFeedback(jobs);
	const normalizedTrend = normalizeTrend(trend);
	const trendRegression = normalizedTrend !== undefined
		&& normalizedTrend.dropPercent > (normalizedTrend.thresholdPercent ?? DEFAULT_REGRESSION_TRIAGE_DROP_PERCENT);
	const actions: RegressionTriageAction[] = [];
	const hypotheses: RegressionTriageHypothesis[] = [];
	if (trendRegression && normalizedTrend) {
		hypotheses.push({
			source: 'review_trend',
			statement: 'Review quality regressed; inspect the latest diff and high-severity findings before changing code.',
		});
	}
	for (const item of feedback.findings) {
		if (item.recommendation === 'none') {
			continue;
		}
		const hypothesis = hypothesisForStage(item.failureStage);
		actions.push({
			findingId: item.findingId,
			jobId: item.latestJobId,
			recommendation: item.recommendation,
			...(item.failureStage ? { failureStage: item.failureStage } : {}),
			hypothesis,
			...(item.recommendation === 'retry_with_approval' ? { recommendedTool: 'retry_agent_job' as const } : {}),
		});
		hypotheses.push({
			source: 'ci_remediation',
			findingId: item.findingId,
			statement: hypothesis,
		});
	}
	const hasRetry = actions.some(action => action.recommendation === 'retry_with_approval');
	const hasManualReview = actions.some(action => action.recommendation === 'manual_review');
	const status: RegressionTriageStatus = hasRetry
		? 'retry_with_approval'
		: hasManualReview || trendRegression
			? 'manual_review'
			: feedback.failedFindings > 0 || feedback.recoveredFindings > 0
				? 'monitor'
				: 'none';
	const priority: RegressionTriagePriority = status === 'manual_review' || trendRegression
		? 'high'
		: status === 'retry_with_approval'
			? 'medium'
			: 'low';
	return {
		status,
		priority,
		...(normalizedTrend ? { trend: normalizedTrend } : {}),
		trendRegression,
		feedback,
		actions,
		hypotheses,
	};
}

export function formatRegressionTriageSummary(plan: RegressionTriagePlan): string {
	const lines = [
		'## Agentic Regression Triage',
		'',
		`**Status:** ${plan.status}`,
		`**Priority:** ${plan.priority}`,
	];
	if (plan.trend) {
		const trend = plan.trend;
		lines.push(
			'',
			`**Trend:** ${escapeText(trend.repo)}/${escapeText(trend.branch)} — ${formatScore(trend.currentScore)}/100 vs ${formatScore(trend.baselineAverage)}/100 baseline; drop ${formatScore(trend.dropPercent)}% (alert only when greater than ${formatScore(trend.thresholdPercent ?? DEFAULT_REGRESSION_TRIAGE_DROP_PERCENT)}%)`,
		);
	}
	lines.push(
		'',
		`**CI feedback:** ${plan.feedback.failedFindings} failed | ${plan.feedback.retryRecommended} retry with approval | ${plan.feedback.manualReview} manual review | ${plan.feedback.recoveredFindings}/${plan.feedback.failedFindings} recovered`,
	);
	if (plan.hypotheses.length > 0) {
		lines.push('', '### Hypotheses', '');
		for (const hypothesis of plan.hypotheses) {
			const source = hypothesis.findingId ? `${hypothesis.source} (${escapeText(hypothesis.findingId)})` : hypothesis.source;
			lines.push(`- **${source}:** ${escapeText(hypothesis.statement)}`);
		}
	}
	if (plan.actions.length > 0) {
		lines.push('', '### Recommended actions', '');
		for (const action of plan.actions) {
			const tool = action.recommendedTool ? ` Use \`${action.recommendedTool}\` only with explicit approval.` : '';
			lines.push(`- **${escapeText(action.findingId)}** (${escapeText(action.jobId)}): \`${action.recommendation}\`.${tool}`);
		}
	}
	lines.push('', 'Read-only plan: no files were changed. Do not retry, apply, push, deploy, or post comments without the existing explicit approval flow.');
	return lines.join('\n');
}

function normalizeTrend(trend: RegressionTriageTrend | undefined): RegressionTriageTrend | undefined {
	if (!trend || typeof trend.repo !== 'string' || !trend.repo.trim() || typeof trend.branch !== 'string' || !trend.branch.trim()) {
		return undefined;
	}
	const numbers = [trend.currentScore, trend.baselineAverage, trend.dropPercent];
	if (numbers.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
		return undefined;
	}
	const thresholdPercent = trend.thresholdPercent ?? DEFAULT_REGRESSION_TRIAGE_DROP_PERCENT;
	if (typeof thresholdPercent !== 'number' || !Number.isFinite(thresholdPercent) || thresholdPercent < 0) {
		return undefined;
	}
	if (trend.windowDays !== undefined && (typeof trend.windowDays !== 'number' || !Number.isFinite(trend.windowDays) || trend.windowDays <= 0)) {
		return undefined;
	}
	if (trend.sampleSize !== undefined && (typeof trend.sampleSize !== 'number' || !Number.isInteger(trend.sampleSize) || trend.sampleSize <= 0)) {
		return undefined;
	}
	return { ...trend, thresholdPercent };
}

function hypothesisForStage(stage: CiRemediationFailureStage | undefined): string {
	switch (stage) {
		case 'generate':
			return 'Fix generation did not produce a usable fix; inspect the finding context before trying again.';
		case 'pre_apply_verification':
			return 'The candidate fix did not pass pre-apply verification; inspect the finding anchor and verification command.';
		case 'approval':
			return 'Approval was denied or unavailable; request explicit human review instead of bypassing approval.';
		case 'apply':
			return 'The approved edit could not be applied; inspect source freshness and apply permissions.';
		case 'post_apply_verification':
			return 'The applied result failed post-apply verification; inspect the applied diff and verification evidence.';
		case 'runtime':
			return 'The agent runtime failed; inspect job error metadata before choosing a remediation.';
		default:
			return 'Inspect the latest job metadata and finding context before choosing a remediation.';
	}
}

function formatScore(value: number): string {
	return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
