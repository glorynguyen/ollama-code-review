import * as vscode from 'vscode';
import { AnalyticsDashboardPanel } from '../analytics';
import { CodeHealthTreeProvider } from '../codeHealth';
import { ReviewCoverageProvider } from '../reviewCoverage';
import { ReviewHistoryPanel, ReviewScoreStore } from '../reviewScore';

export function registerReviewHistoryCommands(
	context: vscode.ExtensionContext,
): [vscode.Disposable, vscode.Disposable] {
	const showReviewHistoryCommand = vscode.commands.registerCommand(
		'ollama-code-review.showReviewHistory',
		() => {
			const store = ReviewScoreStore.getInstance(context.globalStorageUri.fsPath);
			ReviewHistoryPanel.createOrShow(store.getScores(100));
		}
	);

	const showAnalyticsDashboardCommand = vscode.commands.registerCommand(
		'ollama-code-review.showAnalyticsDashboard',
		() => {
			const store = ReviewScoreStore.getInstance(context.globalStorageUri.fsPath);
			AnalyticsDashboardPanel.createOrShow(store.getAllScores());
		}
	);

	return [showReviewHistoryCommand, showAnalyticsDashboardCommand];
}

export function registerReviewCoverageCommands(
	getReviewCoverageProvider: () => ReviewCoverageProvider | undefined,
): [vscode.Disposable, vscode.Disposable, vscode.Disposable, vscode.Disposable, vscode.Disposable] {
	const refreshReviewCoverageCommand = vscode.commands.registerCommand(
		'ollama-code-review.refreshReviewCoverage',
		async () => {
			const reviewCoverageProvider = getReviewCoverageProvider();
			await reviewCoverageProvider?.refresh();
		}
	);

	const copyReviewCoverageSummaryCommand = vscode.commands.registerCommand(
		'ollama-code-review.copyReviewCoverageSummary',
		async () => {
			const reviewCoverageProvider = getReviewCoverageProvider();
			if (!reviewCoverageProvider) {
				vscode.window.showWarningMessage('Review coverage is not available.');
				return;
			}
			await vscode.env.clipboard.writeText(reviewCoverageProvider.getSummaryMarkdown());
			vscode.window.showInformationMessage('Review coverage summary copied to clipboard.');
		}
	);

	const openCoverageFileCommand = vscode.commands.registerCommand(
		'ollama-code-review.openCoverageFile',
		async (uri?: vscode.Uri) => {
			if (!uri) { return; }
			const doc = await vscode.workspace.openTextDocument(uri);
			await vscode.window.showTextDocument(doc, { preview: true });
		}
	);

	const reviewCoverageFileCommand = vscode.commands.registerCommand(
		'ollama-code-review.reviewCoverageFile',
		async (element?: unknown) => {
			const reviewCoverageProvider = getReviewCoverageProvider();
			const file = reviewCoverageProvider?.getFileItem(element);
			if (!file) {
				vscode.window.showWarningMessage('Select a file in the Review Coverage view first.');
				return;
			}
			await vscode.commands.executeCommand('ollama-code-review.reviewFile', file.uri);
		}
	);

	const restoreCoverageReviewCommand = vscode.commands.registerCommand(
		'ollama-code-review.restoreCoverageReview',
		async (element?: unknown) => {
			const reviewCoverageProvider = getReviewCoverageProvider();
			const file = reviewCoverageProvider?.getFileItem(element);
			if (!file?.lastReview) {
				vscode.window.showWarningMessage('This file does not have a stored review to restore.');
				return;
			}
			await vscode.commands.executeCommand('ollama-code-review.restoreReviewFromHistory', file.lastReview);
		}
	);

	return [
		refreshReviewCoverageCommand,
		copyReviewCoverageSummaryCommand,
		openCoverageFileCommand,
		reviewCoverageFileCommand,
		restoreCoverageReviewCommand,
	];
}

export function registerCodeHealthCommands(
	getCodeHealthTreeProvider: () => CodeHealthTreeProvider | undefined,
): [vscode.Disposable, vscode.Disposable, vscode.Disposable, vscode.Disposable] {
	const showCodeHealthCommand = vscode.commands.registerCommand(
		'ollama-code-review.showCodeHealth',
		() => {
			getCodeHealthTreeProvider()?.refresh();
			void vscode.commands.executeCommand('ai-review.code-health.focus');
		}
	);

	const refreshCodeHealthCommand = vscode.commands.registerCommand(
		'ollama-code-review.refreshCodeHealth',
		() => {
			getCodeHealthTreeProvider()?.refresh();
		}
	);

	const copyCodeHealthSummaryCommand = vscode.commands.registerCommand(
		'ollama-code-review.copyCodeHealthSummary',
		async () => {
			const codeHealthTreeProvider = getCodeHealthTreeProvider();
			if (!codeHealthTreeProvider) {
				vscode.window.showWarningMessage('Code Health is not available.');
				return;
			}
			await vscode.env.clipboard.writeText(codeHealthTreeProvider.getSummaryMarkdown());
			vscode.window.showInformationMessage('Code Health summary copied to clipboard.');
		}
	);

	const openHealthFileCommand = vscode.commands.registerCommand(
		'ollama-code-review.openHealthFile',
		async (element?: unknown) => {
			if (!element || typeof element !== 'object') { return; }
			const summary = (element as { summary?: { filePath?: string } }).summary;
			if (!summary?.filePath) { return; }
			const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
			if (!workspaceFolder) { return; }
			const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, summary.filePath);
			try {
				const doc = await vscode.workspace.openTextDocument(fileUri);
				await vscode.window.showTextDocument(doc, { preview: true });
			} catch {
				vscode.window.showWarningMessage(`Could not open file: ${summary.filePath}`);
			}
		}
	);

	return [
		showCodeHealthCommand,
		refreshCodeHealthCommand,
		copyCodeHealthSummaryCommand,
		openHealthFileCommand,
	];
}
