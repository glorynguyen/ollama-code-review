import * as vscode from 'vscode';
import type { ReviewScore, ReviewScoreStore } from '../reviewScore';
import { sendTrendAlertNotifications } from '../notifications';
import {
	analyzeReviewTrend,
	DEFAULT_REVIEW_TREND_DROP_PERCENT,
	DEFAULT_REVIEW_TREND_MIN_SAMPLES,
	DEFAULT_REVIEW_TREND_WINDOW_DAYS,
	formatReviewTrendAlert,
} from './trendAlerts';

export interface ReviewTrendConfig {
	enabled: boolean;
	windowDays: number;
	dropPercent: number;
	minSamples: number;
}

export function getReviewTrendConfig(): ReviewTrendConfig {
	const settings = vscode.workspace.getConfiguration('ollama-code-review').get<Partial<ReviewTrendConfig>>('trendAlerts', {});
	return {
		enabled: settings.enabled !== false,
		windowDays: settings.windowDays ?? DEFAULT_REVIEW_TREND_WINDOW_DAYS,
		dropPercent: settings.dropPercent ?? DEFAULT_REVIEW_TREND_DROP_PERCENT,
		minSamples: settings.minSamples ?? DEFAULT_REVIEW_TREND_MIN_SAMPLES,
	};
}

export function checkReviewTrendAlert(
	scoreEntry: ReviewScore,
	store: ReviewScoreStore,
	outputChannel?: vscode.OutputChannel,
): void {
	try {
		const config = getReviewTrendConfig();
		if (!config.enabled) {
			return;
		}
		const alert = analyzeReviewTrend(store.getAllScores(), scoreEntry, config).alert;
		if (!alert) {
			return;
		}
		const message = formatReviewTrendAlert(alert);
		outputChannel?.appendLine(`[Trend Alerts] ${message}`);
		void vscode.window.showWarningMessage(message, 'View Analytics').then(selection => {
			if (selection === 'View Analytics') {
				void vscode.commands.executeCommand('ollama-code-review.showAnalyticsDashboard');
			}
		});
		void sendTrendAlertNotifications(alert, outputChannel).catch(error => {
			outputChannel?.appendLine(`[Trend Alerts] External notification error: ${error instanceof Error ? error.message : String(error)}`);
		});
	} catch (error) {
		outputChannel?.appendLine(`[Trend Alerts] ${error instanceof Error ? error.message : String(error)}`);
	}
}
