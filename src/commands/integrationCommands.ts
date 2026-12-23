import * as vscode from 'vscode';
import { getGitHubAuth, showAuthSetupGuide } from '../github/auth';
import {
	postPRReview,
	postPRSummaryComment,
	promptAndFetchPR,
	type PRReference,
} from '../github/prReview';
import { getGitLabAuth } from '../gitlab/auth';
import {
	postMRComment,
	promptAndFetchMR,
	type MRReference,
} from '../gitlab/mrReview';
import { getBitbucketAuth } from '../bitbucket/auth';
import {
	postBitbucketPRComment,
	promptAndFetchBitbucketPR,
	type BitbucketPRReference,
} from '../bitbucket/prReview';
import { OllamaReviewPanel } from '../reviewProvider';
import { normalizeReviewResult, toLegacyReviewFinding } from '../reviewFindings';
import { getOllamaModel } from '../utils';
import { type CommandContext } from './commandContext';
import { runGitCommand, selectRepository } from './uiHelpers';

interface RegisterIntegrationCommandsOptions {
	commandContext: CommandContext;
	getGitAPI: () => any;
	runReview: (
		diff: string,
		context: vscode.ExtensionContext,
		reviewType: import('../reviewScore').ReviewType,
	) => Promise<void>;
	onError: (error: unknown, contextMessage: string) => void;
}

export function registerIntegrationCommands(options: RegisterIntegrationCommandsOptions): vscode.Disposable[] {
	const { commandContext, getGitAPI, runReview, onError } = options;
	const context = commandContext.extensionContext;
	const { outputChannel } = commandContext;
	const disposables: vscode.Disposable[] = [];

	// Review GitHub PR command (F-004)
	const reviewGitHubPRCommand = vscode.commands.registerCommand('ollama-code-review.reviewGitHubPR', async () => {
		try {
			const gitAPI = getGitAPI();
			let repoPath = '';

			// Try to get repo path for context detection
			if (gitAPI) {
				const repo = await selectRepository(gitAPI);
				if (repo) {
					repoPath = repo.rootUri.fsPath;
				}
			}

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: 'Authenticating with GitHub...' });

				const result = await promptAndFetchPR(repoPath, runGitCommand);
				if (!result || token.isCancellationRequested) { return; }

				const { diff, ref, info, auth } = result;

				outputChannel.appendLine(`\n--- Reviewing GitHub PR #${ref.prNumber} ---`);
				outputChannel.appendLine(`Title: ${info.title}`);
				outputChannel.appendLine(`Author: ${info.user}`);
				outputChannel.appendLine(`Branch: ${info.headBranch} → ${info.baseBranch}`);
				outputChannel.appendLine(`Changed files: ${info.changedFiles} (+${info.additions}/-${info.deletions})`);
				outputChannel.appendLine('---------------------------------------');

				progress.report({ message: `Reviewing PR #${ref.prNumber}: ${info.title}...` });

				// Store PR context for later "Post to PR" action
				context.globalState.update('activePRContext', {
					owner: ref.owner,
					repo: ref.repo,
					prNumber: ref.prNumber,
					title: info.title,
					url: info.url
				});

				// Use the existing runReview workflow
				await runReview(diff, context, 'pr');
			});
		} catch (error) {
			onError(error, 'Failed to review GitHub PR.');
		}
	});

	// Post Review to GitHub PR command (F-004)
	const postReviewToPRCommand = vscode.commands.registerCommand('ollama-code-review.postReviewToPR', async () => {
		try {
			const prContext = context.globalState.get<{
				owner: string;
				repo: string;
				prNumber: number;
				title: string;
				url: string;
			}>('activePRContext');

			if (!prContext) {
				vscode.window.showErrorMessage(
					'No active PR context. Please run "Review GitHub PR" first.'
				);
				return;
			}

			const panel = OllamaReviewPanel.currentPanel;
			if (!panel) {
				vscode.window.showErrorMessage('No review panel open. Please run a review first.');
				return;
			}

			const reviewContent = panel.getReviewContent();
			if (!reviewContent) {
				vscode.window.showErrorMessage('No review content available.');
				return;
			}

			const auth = await getGitHubAuth(true);
			if (!auth) {
				await showAuthSetupGuide();
				return;
			}

			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const commentStyle = config.get<string>('github.commentStyle', 'summary');
			const model = getOllamaModel(config);

			const ref: PRReference = {
				owner: prContext.owner,
				repo: prContext.repo,
				prNumber: prContext.prNumber
			};

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Posting review to GitHub...',
				cancellable: false
			}, async (progress) => {
				let commentUrl: string;

				if (commentStyle === 'summary') {
					progress.report({ message: 'Posting summary comment...' });
					commentUrl = await postPRSummaryComment(ref, auth, reviewContent, model);
				} else {
					// 'inline' or 'both' — normalize findings and only inline-comment validated anchors
					progress.report({ message: 'Validating review findings against diff...' });
					const originalDiff = panel.getOriginalDiff();
					const structuredReview = panel.getStructuredReview() ?? normalizeReviewResult(reviewContent, originalDiff);
					const findings = structuredReview.findings.map(toLegacyReviewFinding);
					const inlineFindings = findings.filter(f => f.file && f.line);

					progress.report({
						message: `Posting review with ${findings.length} findings (${inlineFindings.length} inline anchor${inlineFindings.length === 1 ? '' : 's'} validated)...`
					});
					commentUrl = await postPRReview(
						ref,
						auth,
						commentStyle === 'both' ? findings : inlineFindings,
						reviewContent,
						model
					);
				}

				const action = await vscode.window.showInformationMessage(
					`Review posted to PR #${prContext.prNumber}!`,
					'Open in Browser',
					'Copy URL'
				);

				if (action === 'Open in Browser') {
					vscode.env.openExternal(vscode.Uri.parse(commentUrl));
				} else if (action === 'Copy URL') {
					await vscode.env.clipboard.writeText(commentUrl);
				}
			});
		} catch (error) {
			onError(error, 'Failed to post review to GitHub PR.');
		}
	});

	// F-015: Review GitLab MR command
	const reviewGitLabMRCommand = vscode.commands.registerCommand('ollama-code-review.reviewGitLabMR', async () => {
		try {
			const gitAPI = getGitAPI();
			let repoPath = '';

			// Try to get repo path for context detection
			if (gitAPI) {
				const repo = await selectRepository(gitAPI);
				if (repo) {
					repoPath = repo.rootUri.fsPath;
				}
			}

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: 'Authenticating with GitLab...' });

				const result = await promptAndFetchMR(repoPath, runGitCommand);
				if (!result || token.isCancellationRequested) { return; }

				const { diff, ref, info, auth } = result;

				outputChannel.appendLine(`\n--- Reviewing GitLab MR !${ref.mrNumber} ---`);
				outputChannel.appendLine(`Title: ${info.title}`);
				outputChannel.appendLine(`Author: ${info.author}`);
				outputChannel.appendLine(`Branch: ${info.sourceBranch} → ${info.targetBranch}`);
				outputChannel.appendLine(`Changed files: ${info.changedFiles} (+${info.additions}/-${info.deletions})`);
				outputChannel.appendLine('---------------------------------------');

				progress.report({ message: `Reviewing MR !${ref.mrNumber}: ${info.title}...` });

				// Store MR context for later "Post to MR" action
				context.globalState.update('activeGitLabMRContext', {
					projectPath: ref.projectPath,
					mrNumber: ref.mrNumber,
					title: info.title,
					webUrl: info.webUrl
				});

				// Use the existing runReview workflow
				await runReview(diff, context, 'pr');
			});
		} catch (error) {
			onError(error, 'Failed to review GitLab MR.');
		}
	});

	// F-015: Post Review to GitLab MR command
	const postReviewToMRCommand = vscode.commands.registerCommand('ollama-code-review.postReviewToMR', async () => {
		try {
			const mrContext = context.globalState.get<{
				projectPath: string;
				mrNumber: number;
				title: string;
				webUrl: string;
			}>('activeGitLabMRContext');

			if (!mrContext) {
				vscode.window.showErrorMessage(
					'No active MR context. Please run "Review GitLab MR" first.'
				);
				return;
			}

			const panel = OllamaReviewPanel.currentPanel;
			if (!panel) {
				vscode.window.showErrorMessage('No review panel open. Please run a review first.');
				return;
			}

			const reviewContent = panel.getReviewContent();
			if (!reviewContent) {
				vscode.window.showErrorMessage('No review content available.');
				return;
			}

			const auth = await getGitLabAuth(true);
			if (!auth) {
				return;
			}

			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const model = getOllamaModel(config);

			const ref: MRReference = {
				projectPath: mrContext.projectPath,
				mrNumber: mrContext.mrNumber
			};

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Posting review to GitLab MR...',
				cancellable: false
			}, async (progress) => {
				progress.report({ message: 'Posting comment...' });
				const commentUrl = await postMRComment(ref, auth, reviewContent, model);

				const action = await vscode.window.showInformationMessage(
					`Review posted to MR !${mrContext.mrNumber}!`,
					'Open in Browser',
					'Copy URL'
				);

				if (action === 'Open in Browser') {
					vscode.env.openExternal(vscode.Uri.parse(commentUrl));
				} else if (action === 'Copy URL') {
					await vscode.env.clipboard.writeText(commentUrl);
				}
			});
		} catch (error) {
			onError(error, 'Failed to post review to GitLab MR.');
		}
	});

	// F-015: Review Bitbucket PR command
	const reviewBitbucketPRCommand = vscode.commands.registerCommand('ollama-code-review.reviewBitbucketPR', async () => {
		try {
			const gitAPI = getGitAPI();
			let repoPath = '';

			// Try to get repo path for context detection
			if (gitAPI) {
				const repo = await selectRepository(gitAPI);
				if (repo) {
					repoPath = repo.rootUri.fsPath;
				}
			}

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: 'Authenticating with Bitbucket...' });

				const result = await promptAndFetchBitbucketPR(repoPath, runGitCommand);
				if (!result || token.isCancellationRequested) { return; }

				const { diff, ref, info, auth } = result;

				outputChannel.appendLine(`\n--- Reviewing Bitbucket PR #${ref.prId} ---`);
				outputChannel.appendLine(`Title: ${info.title}`);
				outputChannel.appendLine(`Author: ${info.author}`);
				outputChannel.appendLine(`Branch: ${info.sourceBranch} → ${info.destinationBranch}`);
				outputChannel.appendLine('---------------------------------------');

				progress.report({ message: `Reviewing PR #${ref.prId}: ${info.title}...` });

				// Store PR context for later "Post to PR" action
				context.globalState.update('activeBitbucketPRContext', {
					workspace: ref.workspace,
					repoSlug: ref.repoSlug,
					prId: ref.prId,
					title: info.title,
					webUrl: info.webUrl
				});

				// Use the existing runReview workflow
				await runReview(diff, context, 'pr');
			});
		} catch (error) {
			onError(error, 'Failed to review Bitbucket PR.');
		}
	});

	// F-015: Post Review to Bitbucket PR command
	const postReviewToBitbucketPRCommand = vscode.commands.registerCommand('ollama-code-review.postReviewToBitbucketPR', async () => {
		try {
			const bbContext = context.globalState.get<{
				workspace: string;
				repoSlug: string;
				prId: number;
				title: string;
				webUrl: string;
			}>('activeBitbucketPRContext');

			if (!bbContext) {
				vscode.window.showErrorMessage(
					'No active PR context. Please run "Review Bitbucket PR" first.'
				);
				return;
			}

			const panel = OllamaReviewPanel.currentPanel;
			if (!panel) {
				vscode.window.showErrorMessage('No review panel open. Please run a review first.');
				return;
			}

			const reviewContent = panel.getReviewContent();
			if (!reviewContent) {
				vscode.window.showErrorMessage('No review content available.');
				return;
			}

			const auth = await getBitbucketAuth(true);
			if (!auth) {
				return;
			}

			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const model = getOllamaModel(config);

			const ref: BitbucketPRReference = {
				workspace: bbContext.workspace,
				repoSlug: bbContext.repoSlug,
				prId: bbContext.prId
			};

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Posting review to Bitbucket PR...',
				cancellable: false
			}, async (progress) => {
				progress.report({ message: 'Posting comment...' });
				const commentUrl = await postBitbucketPRComment(ref, auth, reviewContent, model);

				const action = await vscode.window.showInformationMessage(
					`Review posted to PR #${bbContext.prId}!`,
					'Open in Browser',
					'Copy URL'
				);

				if (action === 'Open in Browser') {
					vscode.env.openExternal(vscode.Uri.parse(commentUrl));
				} else if (action === 'Copy URL') {
					await vscode.env.clipboard.writeText(commentUrl);
				}
			});
		} catch (error) {
			onError(error, 'Failed to post review to Bitbucket PR.');
		}
	});

	disposables.push(
		reviewGitHubPRCommand,
		postReviewToPRCommand,
		reviewGitLabMRCommand,
		postReviewToMRCommand,
		reviewBitbucketPRCommand,
		postReviewToBitbucketPRCommand,
	);

	return disposables;
}
