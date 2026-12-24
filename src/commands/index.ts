import * as vscode from 'vscode';
import * as path from 'path';
import { OllamaReviewPanel } from '../reviewProvider';
import { SkillsService } from '../skillsService';
import { SkillsBrowserPanel } from '../skillsBrowserPanel';
import { getOllamaModel, resolvePrompt } from '../utils';
import { filterDiff, getFilterSummary, getDiffFilterConfigWithYaml } from '../diffFilter';
import {
	getEffectiveReviewPrompt,
	getEffectiveFrameworks,
} from '../config/promptLoader';
import {
	getActiveProfileName,
	getActiveProfile,
	buildProfilePromptContext,
	setActiveProfileName,
} from '../profiles';
import {
	ExplainCodePanel,
	GenerateTestsPanel,
	FixPreviewPanel,
	DocumentationPreviewPanel,
} from '../codeActions';
import {
	getPreCommitGuardConfig,
	isHookInstalled,
	installHook,
	uninstallHook,
	createBypassFile,
	removeBypassFile,
	assessSeverity,
	formatAssessmentSummary
} from '../preCommitGuard';
import type { SeverityAssessment } from '../preCommitGuard';
import {
	gatherContext,
	getContextGatheringConfig,
	formatContextForPrompt,
	ContextBundle,
	readFileContent,
	DependencyRegistry,
	toRelativePath,
	getSignatureHash,
} from '../context';
import { sendNotifications, type NotificationPayload } from '../notifications';
import {
	parseFindingCounts,
	computeScore,
	ReviewScoreStore,
	updateScoreStatusBar,
	isRestorableReviewScore,
	type ReviewScore,
} from '../reviewScore';
import { runAgentReview } from '../agent';
import { createVsCodeAgentJobRuntime } from '../agent/vsCodeJobRuntime';
import { AgentFileStore } from '../agent/persistence';
import type { AgentJobManager } from '../core/agentJobs';
import { createEvaluationRunProvider } from '../core/observability';
import { generateMermaidDiagram } from '../diagramGenerator';
import { parseIssueCategories, extractFilesFromDiff } from '../analytics';
import { checkReviewTrendAlert } from '../analytics/trendAlertService';
import {
	JsonVectorStore,
	resolveRagStoragePath,
	indexWorkspace,
} from '../rag';
import { ReviewDecorationsManager, getAnnotationsConfig } from '../reviewDecorations';
import { ReviewCoverageProvider } from '../reviewCoverage';
import { CodeHealthTreeProvider, getCodeHealthConfig, detectRegressions, notifyRegressions } from '../codeHealth';
import {
	type PerformanceMetrics,
	checkActiveModels,
	getLastPerformanceMetrics,
	clearPerformanceMetrics,
} from './providerClients';
import { providerRegistry } from '../providers';
import {
	selectRepository,
	pickBranch,
	parseSuggestion,
	runGitCommand,
	SuggestionContentProvider,
	OllamaSuggestionProvider,
	updateModelStatusBar,
	updateProfileStatusBar,
} from './uiHelpers';
import {
	getOllamaSuggestion,
	getFileWithImportsExplanation,
	callAIProvider,
} from './aiActions';
import { ComparisonPanel, type ModelComparisonEntry, type ComparisonResult } from '../compareModels';
import { DEFAULT_REVIEW_PROMPT } from '../reviewPromptBuilder';
import {
	FindingLifecycleStore,
	FindingsTreeProvider,
	STRUCTURED_REVIEW_SCHEMA_VERSION,
	normalizeReviewResult,
	renderValidatedReviewMarkdown,
	type ValidatedStructuredReviewResult,
} from '../reviewFindings';
import { scanDiffForSecrets, toStructuredFindings } from '../secretScanner';
import { AutoReviewManager } from '../autoReview';
import { MonorepoResolver } from '../autoReview/monorepo';
import { buildFunctionContext } from '../autoReview/smartContext';
import { mcpBridge, createMcpServer, type McpServerInstance } from '../mcp';
import { disposeSembleService } from '../mcp/sembleService';
import { type CommandContext } from './commandContext';
import {
	extractCommitHashFromCommandArgs,
	extractRepositoryPathFromCommandArgs,
} from './commitContext';
import { registerAiActionCommands } from './aiActionCommands';
import { registerIntegrationCommands } from './integrationCommands';
import { registerFindingsCommands } from './findingsCommands';
import { registerSupplyChainCommands } from './supplyChainCommands';
import { registerBenchmarkCommands } from './benchmarkCommands';
import { registerReloadCommands } from './reloadCommands';
import { registerSettingsCommands } from './settingsCommands';
import { registerReleaseCommands } from './releaseCommands';
import { registerRagCommands } from './ragCommands';
import {
	registerCodeHealthCommands,
	registerReviewCoverageCommands,
	registerReviewHistoryCommands,
} from './reviewStatusCommands';
import { formatReviewPlan } from '../planner';
import { getCredential, migrateLegacyCredentials, storeCredential } from '../credentials';

import {
	createReviewPipeline,
	IMPORT_MAX_DEPTH,
	IMPORT_PER_FILE_LIMIT,
	IMPORT_TOTAL_BUDGET,
	type ReviewGenerationResult,
} from './reviewPipeline';
import { createCommitMessageGenerator } from './commitMessage';
import { createErrorHandler } from './errorHandler';
export { checkActiveModels, getLastPerformanceMetrics, clearPerformanceMetrics };
export type { PerformanceMetrics };

const V0_MODELS = [{ label: 'v0-auto', description: 'v0 Auto - Automatically selects the best model for the task' },
{ label: 'v0-mini', description: 'v0 Mini - Fastest response time, ideal for quick fixes' },
{ label: 'v0-pro', description: 'v0 Pro - Balanced performance and intelligence' },
{ label: 'v0-max', description: 'v0 Max - Most powerful model for complex logic and architecture' },
{ label: 'v0-max-fast', description: 'v0 Max Fast - High-performance version of the Max model' }];

// ---------------------------------------------------------------------------

export let outputChannel: vscode.OutputChannel;
let _skillsServiceInstance: SkillsService | null = null;

export function getSkillsService(): SkillsService | null {
	return _skillsServiceInstance;
}

export function setSkillsService(service: SkillsService | null): void {
	_skillsServiceInstance = service;
}

// F-016: Score status bar item (initialised in activate())
let scoreStatusBarItem: vscode.StatusBarItem | undefined;
// Extension context reference for score store (set in activate())
let extensionGlobalStoragePath: string | undefined;

// F-031: Findings Explorer tree provider (initialised in activate())
let findingsTreeProvider: FindingsTreeProvider | undefined;
let findingLifecycleStore: FindingLifecycleStore | undefined;
let profileStatusBarItemRef: vscode.StatusBarItem | undefined;
let reviewCoverageProvider: ReviewCoverageProvider | undefined;
let codeHealthTreeProvider: CodeHealthTreeProvider | undefined;

// F-009: RAG vector store (initialised lazily in activate())
let ragVectorStore: JsonVectorStore | undefined;
// Whether the Ollama embedding model is reachable (checked lazily)
let ragUseOllamaEmbeddings: boolean | undefined;

// MCP Server instance (initialised in activate() if enabled)
let mcpServerInstance: McpServerInstance | undefined;
let agentJobManager: AgentJobManager | undefined;
let agentFileStore: AgentFileStore | undefined;

/** F-050: Code Health — check for regressions after each scored review. */
function checkCodeHealthRegression(scoreEntry: ReviewScore, store: ReviewScoreStore): void {
	try {
		const healthCfg = getCodeHealthConfig();
		if (healthCfg.enabled) {
			const allScores = store.getScores();
			const result = detectRegressions(scoreEntry, allScores, healthCfg.regressionThreshold);
			notifyRegressions(result, outputChannel);
			codeHealthTreeProvider?.refresh();
		}
	} catch { /* non-fatal */ }
	checkReviewTrendAlert(scoreEntry, store, outputChannel);
}

export interface SelectedFilesClipboardBundle {
	content: string;
	fileCount: number;
}

export function buildBranchDiffClipboardContent(
	fromRef: string,
	toRef: string,
	filesArray: string[],
	filteredDiff: string,
	contextSection?: string,
): string {
	const sections: string[] = [
		`## Code changes between \`${fromRef}\` and \`${toRef}\``,
		'',
		`**Changed files (${filesArray.length}):**`,
		...filesArray.map(f => `- ${f}`),
		'',
		'### Diff',
		'```diff',
		filteredDiff,
		'```',
	];

	if (contextSection) {
		sections.push(contextSection);
	}

	return sections.join('\n');
}

export async function buildSelectedFilesClipboardBundle(
	candidates: readonly vscode.Uri[],
	options: {
		progress?: vscode.Progress<{ message?: string }>;
		token?: vscode.CancellationToken;
	} = {},
): Promise<SelectedFilesClipboardBundle> {
	const fileUris: vscode.Uri[] = [];
	const seen = new Set<string>();

	for (const candidate of candidates) {
		if (options.token?.isCancellationRequested) {
			return { content: '', fileCount: 0 };
		}

		try {
			const stat = await vscode.workspace.fs.stat(candidate);
			if ((stat.type & vscode.FileType.File) !== vscode.FileType.File) {
				continue;
			}

			const key = candidate.toString();
			if (!seen.has(key)) {
				seen.add(key);
				fileUris.push(candidate);
			}
		} catch {
			// Ignore inaccessible selections and let the caller decide how to report an empty result.
		}
	}

	const sections: string[] = [];
	for (const fileUri of fileUris) {
		if (options.token?.isCancellationRequested) {
			return { content: '', fileCount: 0 };
		}

		const relativePath = vscode.workspace.asRelativePath(fileUri);
		options.progress?.report({ message: `Reading ${relativePath}...` });

		const content = await readFileContent(fileUri);
		if (content === undefined) {
			sections.push(`=== File: ${relativePath} ===\n[Could not read file]\n`);
			continue;
		}

		sections.push(`=== File: ${relativePath} ===\n${content}\n`);
	}

	return {
		content: sections.join('\n'),
		fileCount: fileUris.length,
	};
}

// ---------------------------------------------------------------------------
// Project Code helpers (Jira ticket prefix for commit messages)
// ---------------------------------------------------------------------------

/**
 * Ensure the projectCode setting is configured. If empty, prompt the user
 * to enter their Jira project code and persist it at the most specific level
 * available: WorkspaceFolder (per-repo) when a folder URI is known, otherwise
 * Global (user-level) as a fallback.
 *
 * @param repoUri - URI of the git repository root (e.g. `repo.rootUri`). When
 *   provided the setting is read from and written to that specific workspace
 *   folder, enabling different project codes across multi-root workspaces.
 * Returns the project code string, or `undefined` if the user cancels.
 */
async function ensureProjectCode(repoUri?: vscode.Uri): Promise<string | undefined> {
	const config = repoUri
		? vscode.workspace.getConfiguration('ollama-code-review', repoUri)
		: vscode.workspace.getConfiguration('ollama-code-review');

	// When we know which repo we're in, only use the folder-scoped value.
	// config.get() falls back through Folder → Workspace → Global, which
	// causes a projectCode set for repo A to leak into repo B.
	const folder = repoUri ? vscode.workspace.getWorkspaceFolder(repoUri) : undefined;
	let code = '';
	if (folder) {
		const inspection = config.inspect<string>('projectCode');
		code = (inspection?.workspaceFolderValue ?? '').trim();
	} else {
		code = config.get<string>('projectCode', '').trim();
	}
	// Sentinel: user previously opted out of project code for this repo.
	if (code.toUpperCase() === 'NONE') { return undefined; }
	if (code) { return code; }

	// Give the user three choices instead of a bare input box so they can
	// permanently opt out of the Jira ticket prefix for this repo.
	const choice = await vscode.window.showQuickPick(
		[
			{ label: '$(pencil) Enter Project Code', description: 'Type your Jira project code (e.g., HWWW)', value: 'enter' as const },
			{ label: "$(circle-slash) Don't use project code", description: 'Never add a ticket prefix for this repo', value: 'none' as const },
			{ label: '$(debug-step-over) Skip this time', description: 'No prefix now, ask again next time', value: 'skip' as const },
		],
		{ placeHolder: 'Jira Project Code for commit messages', ignoreFocusOut: true },
	);

	if (!choice || choice.value === 'skip') { return undefined; }

	if (choice.value === 'none') {
		// Persist "NONE" so we never prompt again for this repo.
		if (folder) {
			const folderConfig = vscode.workspace.getConfiguration('ollama-code-review', folder.uri);
			await folderConfig.update('projectCode', 'NONE', vscode.ConfigurationTarget.WorkspaceFolder);
		} else {
			await config.update('projectCode', 'NONE', vscode.ConfigurationTarget.Global);
		}
		return undefined;
	}

	// choice.value === 'enter' — show input box to type the code.
	const input = await vscode.window.showInputBox({
		prompt: 'Enter your Jira Project Code (e.g., HWWW)',
		placeHolder: 'HWWW',
		ignoreFocusOut: true,
		validateInput: (v) => {
			const t = v.trim();
			if (t.toUpperCase() === 'NONE') { return '"NONE" is reserved — choose a different code'; }
			return /^[A-Z][A-Z0-9_-]*$/i.test(t) ? null : 'Must start with a letter; only letters, digits, hyphens, or underscores';
		},
	});
	code = input?.trim() ?? '';
	if (!code) { return undefined; }

	// Persist at the most specific level available.
	if (folder) {
		const folderConfig = vscode.workspace.getConfiguration('ollama-code-review', folder.uri);
		await folderConfig.update('projectCode', code.toUpperCase(), vscode.ConfigurationTarget.WorkspaceFolder);
	} else {
		await config.update('projectCode', code.toUpperCase(), vscode.ConfigurationTarget.Global);
	}

	return code.toUpperCase();
}

/**
 * Try to extract a Jira ticket ID (e.g. HWWW-123) from the current branch name.
 * Falls back to `PROJECT-XXX` if no match is found.
 */
async function resolveTicketId(repoPath: string, projectCode: string): Promise<string> {
	try {
		const branch = (await runGitCommand(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
		const upper = projectCode.toUpperCase();
		const pattern = new RegExp(`(${upper}-\\d+)`, 'i');
		const match = branch.match(pattern);
		if (match) {
			return match[1].toUpperCase();
		}
	} catch {
		// ignore — fall through to placeholder
	}
	return `${projectCode.toUpperCase()}-XXX`;
}

interface GitCommitDetails {
	hash: string;
	message: string;
	parents: string[];
	authorName?: string;
	commitDate?: Date;
}

interface CommitQuickPickItem extends vscode.QuickPickItem {
	hash: string;
}

function showScoreStatusBar(score: number): void {
	if (!scoreStatusBarItem) {
		return;
	}

	updateScoreStatusBar(scoreStatusBarItem, score);
	scoreStatusBarItem.show();
}

function restoreScoreStatusBar(globalStoragePath: string | undefined): void {
    if (!globalStoragePath) { return; }
    try {
        const lastScore = ReviewScoreStore.getInstance(globalStoragePath).getLastScore();
        if (lastScore?.score !== undefined) {
            showScoreStatusBar(lastScore.score);
        }
    } catch (err) {
        console.error('Failed to restore score status bar:', err);
    }
}

/**
 * F-048: Rebuild the Findings Explorer and inline annotations from a persisted
 * review score, without re-running the AI. Reused by both the manual
 * "restore from history" command (showPanel: true) and the on-activation
 * auto-restore (showPanel: false).
 *
 * @returns true if the review was restored, false if the data was missing/invalid
 *          or the findings view is unavailable.
 */
async function restoreReviewState(
	score: ReviewScore,
	context: vscode.ExtensionContext,
	opts: { showPanel: boolean },
): Promise<boolean> {
	if (!isRestorableReviewScore(score) || !findingsTreeProvider) {
		return false;
	}

	const reviewText = renderValidatedReviewMarkdown(score.findings);
	const diff = score.diff;
	const reviewedAt = Date.parse(score.timestamp);

	// 1. Findings tree — age indicator reflects the original review time.
	findingsTreeProvider.setFindings(reviewText, diff, Number.isFinite(reviewedAt) ? reviewedAt : Date.now());
	await vscode.commands.executeCommand('setContext', 'ollama-code-review.hasFindings', findingsTreeProvider.count > 0);

	// 2. Inline editor decorations.
	try {
		if (getAnnotationsConfig().enabled) {
			ReviewDecorationsManager.getInstance().applyFromReview(reviewText, diff);
		}
	} catch (err) {
		outputChannel.appendLine(`[Restore] Decoration error: ${err}`);
		if (opts.showPanel) {
			vscode.window.showWarningMessage('Review restored but inline decorations could not be applied.');
		}
	}

	// 3. Optionally reopen the review panel (no AI re-trigger).
	if (opts.showPanel) {
		const metrics = {
			model: score.model,
			provider: undefined,
			durationMs: score.durationMs ?? 0,
			totalTokens: 0, // Token counts are not persisted in ReviewScore; zero indicates restored review
			activeProfile: score.profile,
		};
		OllamaReviewPanel.createOrShow(reviewText, diff, context, metrics, score.findings);
	}

	return true;
}

/**
 * F-048: On activation, silently restore the most recent review's findings and
 * annotations so the user keeps their review context across VS Code restarts.
 * Opt-out via the `ollama-code-review.restoreLastReview` setting. Non-fatal.
 */
async function restoreLastReviewFindings(context: vscode.ExtensionContext): Promise<void> {
	if (!extensionGlobalStoragePath) { return; }
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	if (!config.get<boolean>('restoreLastReview', true)) { return; }

	try {
		const lastScore = ReviewScoreStore.getInstance(extensionGlobalStoragePath).getLastScore();
		if (lastScore && isRestorableReviewScore(lastScore)) {
			const restored = await restoreReviewState(lastScore, context, { showPanel: false });
			if (restored) {
				outputChannel.appendLine('[Restore] Restored last review findings on activation.');
			}
		}
	} catch (err) {
		outputChannel.appendLine(`[Restore] Auto-restore failed: ${err}`);
	}
}

/**
 * Selects a Git repository from the workspace.
 * - If only one repo, returns it.
 * - If multiple, tries to find one matching the active editor.
 * - If no match, prompts the user to choose.
 * @param gitAPI The Git API instance.
 * @returns The selected repository object, or undefined if none is selected.
 */

/**
 * Gathers downstream impact context for a diff by finding which workspace files
 * import the changed files. Returns a formatted string suitable for injection
 * into a review prompt, or an empty string if no impact is found or if analysis
 * fails. An empty return value may indicate either no downstream consumers or
 * an analysis error (which is logged to the output channel but not propagated,
 * keeping impact analysis non-fatal like other context-gathering operations).
 */
function gatherImpactContext(diff: string, outputChannel: vscode.OutputChannel): string {
	try {
		const changedFiles = extractFilesFromDiff(diff);
		if (changedFiles.length === 0) {
			return '';
		}
		const depRegistry = DependencyRegistry.getInstance();
		const impacts: string[] = [];
		for (const file of changedFiles) {
			const importers = depRegistry.getImporters(file);
			if (importers.length > 0) {
				impacts.push(`- **${file}** is imported by: ${importers.join(', ')}`);
			}
		}
		if (impacts.length > 0) {
			outputChannel.appendLine(`[Impact Agent] Identified ${impacts.length} file(s) with downstream impact.`);
			return `The following changed files have downstream consumers. Please pay special attention to breaking changes in their public APIs or exported signatures:\n${impacts.join('\n')}\n\nAssess whether these changes might require updates in the importing files.`;
		}
	} catch (err) {
		const errMsg = err instanceof Error ? err.message : String(err);
		outputChannel.appendLine(`[Impact Agent] Error: ${errMsg}`);
	}
	return '';
}

export async function activate(context: vscode.ExtensionContext) {
	await migrateLegacyCredentials(context);
	const skillsService = await SkillsService.create(context);
	// Store reference for cleanup on deactivation
	setSkillsService(skillsService);
	outputChannel = vscode.window.createOutputChannel("Ollama Code Review");
	mcpBridge.initialize(context, outputChannel);
	const suggestionProvider = new SuggestionContentProvider();

	// Create status bar item for model selection (appears in bottom status bar)
	const modelStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
	modelStatusBarItem.command = 'ollama-code-review.selectModel';
	updateModelStatusBar(modelStatusBarItem);
	modelStatusBarItem.show();
	context.subscriptions.push(modelStatusBarItem);

	// Create status bar item for profile selection (next to model selector)
	const profileStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
	profileStatusBarItemRef = profileStatusBarItem;
	profileStatusBarItem.command = 'ollama-code-review.selectProfile';
	updateProfileStatusBar(profileStatusBarItem, context);
	profileStatusBarItem.show();
	context.subscriptions.push(profileStatusBarItem);

	const commandContext: CommandContext = {
		extensionContext: context,
		outputChannel,
		getGlobalStoragePath: () => extensionGlobalStoragePath,
		getLifecycleStoragePath: () => context.storageUri?.fsPath ?? extensionGlobalStoragePath,
		showScoreStatusBar,
		suggestionProvider,
	};

	const {
		getGitAPI,
		renderSecretScannerMarkdown,
		buildReviewPlanForDiff,
		runReview,
		runFileReview,
		getOllamaFileReview,
		resolveImportsRecursively,
		getOllamaReview,
	} = createReviewPipeline({
		outputChannel,
		getGlobalStoragePath: () => extensionGlobalStoragePath,
		getFindingsTreeProvider: () => findingsTreeProvider,
		getFindingLifecycleStore: () => findingLifecycleStore,
		getReviewCoverageProvider: () => reviewCoverageProvider,
		getProfileStatusBarItem: () => profileStatusBarItemRef,
		getRagVectorStore: () => ragVectorStore,
		getRagUseOllamaEmbeddings: () => ragUseOllamaEmbeddings,
		setRagUseOllamaEmbeddings: value => { ragUseOllamaEmbeddings = value; },
		getSkillsService: () => _skillsServiceInstance,
		gatherImpactContext,
		checkCodeHealthRegression,
		showScoreStatusBar,
	});

	const getOllamaCommitMessage = createCommitMessageGenerator(outputChannel);
	const handleError = createErrorHandler(outputChannel);

	const findingsCommands = registerFindingsCommands(commandContext);
	findingsTreeProvider = findingsCommands.provider;
	findingLifecycleStore = findingsCommands.lifecycleStore;
	const supplyChainCommands = registerSupplyChainCommands(commandContext);
	context.subscriptions.push(...supplyChainCommands);
	const benchmarkCommands = registerBenchmarkCommands(commandContext);
	context.subscriptions.push(...benchmarkCommands);

	const planReviewCommand = vscode.commands.registerCommand(
		'ollama-code-review.planReview',
		async () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				vscode.window.showWarningMessage('Open a workspace folder first.');
				return;
			}
			let diff = '';
			try {
				diff = await runGitCommand(folder.uri.fsPath, ['diff', '--staged']);
				if (!diff.trim()) { diff = await runGitCommand(folder.uri.fsPath, ['diff', 'HEAD']); }
			} catch (err) {
				vscode.window.showWarningMessage('Could not read git diff: ' + (err instanceof Error ? err.message : String(err)));
				return;
			}
			if (!diff.trim()) {
				vscode.window.showInformationMessage('No staged or unstaged changes to plan.');
				return;
			}
			const plan = buildReviewPlanForDiff(diff, context, vscode.workspace.getConfiguration('ollama-code-review'));
			const report = formatReviewPlan(plan);
			const doc = await vscode.workspace.openTextDocument({ content: report, language: 'markdown' });
			await vscode.window.showTextDocument(doc, { preview: true });
			const actions: string[] = [];
			const currentProfile = getActiveProfileName(context) ?? 'general';
			if (plan.recommendedProfile !== currentProfile) {
				actions.push('Use ' + plan.recommendedProfile + ' profile');
			}
			if (plan.mode === 'agentic') { actions.push('Run Agentic Review'); }
			actions.push('Copy Plan');
			const choice = await vscode.window.showInformationMessage('Review plan: ' + plan.summary, ...actions);
			if (choice === 'Copy Plan') {
				await vscode.env.clipboard.writeText(report);
				vscode.window.setStatusBarMessage('$(clippy) Review plan copied', 3000);
			} else if (choice && choice.startsWith('Use ')) {
				await setActiveProfileName(context, plan.recommendedProfile);
				if (profileStatusBarItemRef) { updateProfileStatusBar(profileStatusBarItemRef, context); }
				vscode.window.showInformationMessage('Active review profile: ' + plan.recommendedProfile);
			} else if (choice === 'Run Agentic Review') {
				await vscode.commands.executeCommand('ollama-code-review.agentReview');
			}
		},
	);
	context.subscriptions.push(planReviewCommand);
	context.subscriptions.push(...findingsCommands.disposables);

	// Register profile selection command
	const settingsCommands = registerSettingsCommands({
		commandContext,
		skillsService,
		modelStatusBarItem,
		profileStatusBarItem,
		v0Models: V0_MODELS,
	});
	context.subscriptions.push(...settingsCommands);

	const releaseCommands = registerReleaseCommands(commandContext);
	context.subscriptions.push(...releaseCommands);

	const reloadCommands = registerReloadCommands(commandContext);
	context.subscriptions.push(...reloadCommands);

	context.subscriptions.push(
		vscode.workspace.registerTextDocumentContentProvider('ollama-suggestion', suggestionProvider)
	);

	context.subscriptions.push(
		vscode.languages.registerCodeActionsProvider('*', new OllamaSuggestionProvider(), {
			providedCodeActionKinds: OllamaSuggestionProvider.providedCodeActionKinds
		})
	);

	context.subscriptions.push(...registerAiActionCommands(commandContext, handleError));

	const reviewStagedChangesCommand = vscode.commands.registerCommand('ollama-code-review.reviewChanges', async (scmRepo?: any) => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			let repo: any;
			if (scmRepo) {
				repo = scmRepo;
			} else {
				repo = await selectRepository(gitAPI);
			}
			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}
			const repoPath = repo.rootUri.fsPath;
			const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);
			await runReview(diffResult, context, 'staged');
		} catch (error) {
			handleError(error, "Failed to review staged changes.");
		}
	});

	// F-042: Standalone command for scanning secrets in staged files
	const scanSecretsCommand = vscode.commands.registerCommand('ollama-code-review.scanSecrets', async () => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			const repo = await selectRepository(gitAPI);
			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}
			const repoPath = repo.rootUri.fsPath;
			const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);

			if (!diffResult || !diffResult.trim()) {
				vscode.window.showInformationMessage('No staged changes found to scan.');
				return;
			}

			const secrets = scanDiffForSecrets(diffResult);

			if (secrets.length === 0) {
				vscode.window.showInformationMessage('✅ No secrets found in the staged changes.');
				return;
			}

			// Surface secrets in the findings tree
			if (findingsTreeProvider) {
				// Inject the secrets into the findings tree, clearing any existing ones
				const secretsStructured = toStructuredFindings(secrets);

				const mockStructuredReview = {
					schemaVersion: STRUCTURED_REVIEW_SCHEMA_VERSION,
					summary: 'Secret Scanner Results',
					findings: secretsStructured
				} satisfies ValidatedStructuredReviewResult;

				const secretsMarkdown = renderSecretScannerMarkdown(secrets);

				// We overwrite whatever was there
				findingsTreeProvider.setFindings(secretsMarkdown, diffResult);

				// Show the review panel as well
				const metrics = getLastPerformanceMetrics();
				try {
					OllamaReviewPanel.createOrShow(
						secretsMarkdown,
						diffResult,
						context,
						metrics,
						mockStructuredReview,
						'Secret Scan'
					);
				} catch (err) {
					outputChannel.appendLine(`[Secret Scanner] Failed to open review panel: ${err}`);
					vscode.window.showWarningMessage('Secrets found, but failed to open the review panel. See the output channel for details.');
				}

				// Ensure tree UI is visible even if the panel fails to render
				try {
					await vscode.commands.executeCommand('setContext', 'ollama-code-review.hasFindings', true);
					await vscode.commands.executeCommand('ollama-code-review.findingsView.focus');
				} catch (err) {
					outputChannel.appendLine(`[Secret Scanner] Failed to update UI context: ${err}`);
				}
			} else {
				const details = secrets.map((secret) => `${secret.file}:${secret.line} — ${secret.message}`).join('\n');
				outputChannel.appendLine(`[Secret Scanner] Found ${secrets.length} critical secret(s) in staging:\n${details}`);

				const action = await vscode.window.showWarningMessage(
					`Found ${secrets.length} critical secret(s) in staging.`,
					'Show Details',
				);
				if (action === 'Show Details') {
					outputChannel.show(true);
				}
			}

		} catch (error) {
			handleError(error, 'Failed to scan for secrets.');
		}
	});

	const reviewCommitCommand = vscode.commands.registerCommand('ollama-code-review.reviewCommit', async (...commandArgs: any[]) => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }

			let repo: any;
			let commitHash = extractCommitHashFromCommandArgs(commandArgs);
			const repoPathFromArgs = extractRepositoryPathFromCommandArgs(commandArgs);

			// Handle different invocation contexts
			if (repoPathFromArgs) {
				const normalizedRepoPath = path.resolve(repoPathFromArgs);
				repo = gitAPI.repositories.find((candidate: any) =>
					candidate.rootUri?.fsPath && path.resolve(candidate.rootUri.fsPath) === normalizedRepoPath
				);
			}

			const firstArg = commandArgs[0];
			if (!repo && firstArg?.rootUri) {
				// SCM repository context
				repo = firstArg;
			}

			if (!repo) {
				repo = await selectRepository(gitAPI);
			}

			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}

			const repoPath = repo.rootUri.fsPath;

			// If we don't have a commit hash yet, prompt for it or show a picker
			if (!commitHash) {
				const inputHash = await vscode.window.showInputBox({
					prompt: 'Enter commit hash to review (or leave empty to select from recent commits)',
					placeHolder: 'e.g., abc123 or HEAD~1'
				});

				if (inputHash === undefined) { return; } // User cancelled

				if (inputHash.trim()) {
					commitHash = inputHash.trim();
				} else {
					// Show commit picker
					await vscode.window.withProgress({
						location: vscode.ProgressLocation.Notification,
						title: 'Loading commits...',
						cancellable: false
					}, async () => {
						const log = await repo.log({ maxEntries: 50 }) as GitCommitDetails[];

						const quickPickItems: CommitQuickPickItem[] = log.map(commit => ({
							label: `$(git-commit) ${commit.message.split('\n')[0]}`,
							description: `${commit.hash.substring(0, 7)} by ${commit.authorName || 'Unknown'}`,
							detail: commit.commitDate ? new Date(commit.commitDate).toLocaleString() : '',
							hash: commit.hash
						}));

						const selected = await vscode.window.showQuickPick(quickPickItems, {
							placeHolder: 'Select a commit to review',
							matchOnDescription: true
						});

						if (selected) {
							commitHash = selected.hash;
						}
					});
				}
			}

			if (!commitHash) { return; }

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: `Getting commit details for ${commitHash!.substring(0, 7)}...` });

				// Get commit details
				const commitDetails = await repo.getCommit(commitHash);
				if (token.isCancellationRequested) { return; }

				progress.report({ message: 'Generating diff...' });

				let diffResult: string;
				let parentHashOrEmptyTree: string;

				// Handle initial commit (no parents) vs regular commits
				if (commitDetails.parents.length > 0) {
					parentHashOrEmptyTree = commitDetails.parents[0];
					diffResult = await runGitCommand(repoPath, ['diff', `${parentHashOrEmptyTree}..${commitHash}`]);
				} else {
					// Initial commit - compare against empty tree
					parentHashOrEmptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
					diffResult = await runGitCommand(repoPath, ['diff', parentHashOrEmptyTree, commitHash as unknown as string]);
				}

				if (token.isCancellationRequested) { return; }

				// Get list of changed files for logging
				const filesList = await runGitCommand(repoPath, ['diff', '--name-only', parentHashOrEmptyTree, commitHash as unknown as string]);
				const filesArray = filesList.trim().split('\n').filter(Boolean);

				outputChannel.appendLine(`\n--- Reviewing Commit: ${commitHash!.substring(0, 7)} ---`);
				outputChannel.appendLine(`Commit Message: ${commitDetails.message.split('\n')[0]}`);
				outputChannel.appendLine(`Author: ${commitDetails.authorName || 'Unknown'}`);
				outputChannel.appendLine(`Changed files (${filesArray.length}):`);
				filesArray.forEach(f => outputChannel.appendLine(`  - ${f}`));
				outputChannel.appendLine('---------------------------------------');

				progress.report({ message: 'Running review...' });
				await runReview(diffResult, context, 'commit');
			});

		} catch (error) {
			handleError(error, 'Failed to review commit.');
		}
	});

	const reviewCommitRangeCommand = vscode.commands.registerCommand('ollama-code-review.reviewCommitRange', async () => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			const repo = await selectRepository(gitAPI);
			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}
			const repoPath = repo.rootUri.fsPath;

			const commitToRef = (await vscode.window.showInputBox({
				prompt: "Enter the newest commit or branch to include in the review (e.g., HEAD)",
				placeHolder: "Default: HEAD",
				value: "HEAD"
			}))?.trim();

			if (!commitToRef) { return; }

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: "Ollama Code Review",
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: "Fetching commit history..." });
				const log = await repo.log({ maxEntries: 100, range: commitToRef }) as GitCommitDetails[];
				if (token.isCancellationRequested) { return; }

				const quickPickItems: CommitQuickPickItem[] = log.map(commit => ({
					label: `$(git-commit) ${commit.message.split('\n')[0]}`,
					description: `${commit.hash.substring(0, 7)} by ${commit.authorName || 'Unknown'}`,
					detail: commit.commitDate ? new Date(commit.commitDate).toLocaleString() : '',
					hash: commit.hash
				}));

				progress.report({ message: "Awaiting your selection..." });
				const selectedStartCommit = await vscode.window.showQuickPick(quickPickItems, {
					placeHolder: "Select the first commit to INCLUDE in the review (the base of your changes)",
					canPickMany: false,
					matchOnDescription: true
				});

				if (!selectedStartCommit || token.isCancellationRequested) { return; }

				const startCommitDetails = await repo.getCommit(selectedStartCommit.hash);

				progress.report({ message: 'Generating diff using git...' });

				let diffResult: string;
				let parentHashOrEmptyTree: string;

				if (startCommitDetails.parents.length > 0) {
					parentHashOrEmptyTree = startCommitDetails.parents[0];
					diffResult = await runGitCommand(repoPath, ['diff', parentHashOrEmptyTree, commitToRef]);
				} else {
					parentHashOrEmptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // empty tree hash
					outputChannel.appendLine(`Info: Initial commit selected. Diffing all changes up to ${commitToRef}.`);
					diffResult = await runGitCommand(repoPath, ['diff', parentHashOrEmptyTree, commitToRef]);
				}

				// Get changed files list and show in output channel
				const filesList = await runGitCommand(repoPath, ['diff', '--name-only', parentHashOrEmptyTree, commitToRef]);
				const filesArray = filesList.trim().split('\n').filter(Boolean);

				outputChannel.appendLine(`\n--- Changed files in selected range (${filesArray.length}) ---`);
				filesArray.forEach(f => outputChannel.appendLine(f));
				outputChannel.appendLine('---------------------------------------');

				await runReview(diffResult, context, 'commit-range');
			});

		} catch (error) {
			handleError(error, `Failed to generate commit diff.`);
		}
	});

	const reviewChangesBetweenTwoBranchesCommand = vscode.commands.registerCommand('ollama-code-review.reviewChangesBetweenTwoBranches', async () => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			const repo = await selectRepository(gitAPI);
			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}
			const repoPath = repo.rootUri.fsPath;
			const repoConfig = vscode.workspace.getConfiguration('ollama-code-review', repo.rootUri);
			const defaultBaseBranch = repoConfig.get<string>('defaultBaseBranch', '').trim();
			const currentBranch = repo.state?.HEAD?.name;

			const fromRef = defaultBaseBranch || await pickBranch(repo, {
				placeHolder: 'Select the base branch to compare from',
			});
			if (!fromRef) { return; }

			const toRef = await pickBranch(repo, {
				placeHolder: 'Select the target branch to compare to',
				currentBranch,
			});
			if (!toRef) { return; }

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: `Generating diff between ${fromRef} and ${toRef}...` });

				const diffResult = await runGitCommand(repoPath, ['diff', `${fromRef}...${toRef}`]);
				if (token.isCancellationRequested) { return; }

				const filesList = await runGitCommand(repoPath, ['diff', '--name-only', `${fromRef}...${toRef}`]);
				const filesArray = filesList.trim().split('\n').filter(Boolean);
				const mcpEnabled = vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('mcp.enabled', false);

				outputChannel.appendLine(`\n--- Changed files between ${fromRef} and ${toRef} (${filesArray.length}) ---`);
				filesArray.forEach(f => outputChannel.appendLine(f));
				outputChannel.appendLine('---------------------------------------');

				await runReview(diffResult, context, 'branch-compare');
			});
		} catch (error) {
			handleError(error, 'Failed to review changes between branches.');
		}
	});

	const copyBranchDiffForLLMCommand = vscode.commands.registerCommand('ollama-code-review.copyBranchDiffForLLM', async () => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			const repo = await selectRepository(gitAPI);
			if (!repo) {
				vscode.window.showInformationMessage('No Git repository found.');
				return;
			}
			const repoPath = repo.rootUri.fsPath;
			const repoConfig = vscode.workspace.getConfiguration('ollama-code-review', repo.rootUri);
			const defaultBaseBranch = repoConfig.get<string>('defaultBaseBranch', '').trim();
			const currentBranch = repo.state?.HEAD?.name;

			const fromRef = defaultBaseBranch || await pickBranch(repo, {
				placeHolder: 'Select the base branch to compare from',
			});
			if (!fromRef) { return; }

			const toRef = await pickBranch(repo, {
				placeHolder: 'Select the target branch to compare to',
				currentBranch,
			});
			if (!toRef) { return; }

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Ollama Code Review',
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: `Generating diff between ${fromRef} and ${toRef}...` });

				const diffResult = await runGitCommand(repoPath, ['diff', `${fromRef}...${toRef}`]);
				if (token.isCancellationRequested) { return; }

				if (!diffResult || !diffResult.trim()) {
					vscode.window.showInformationMessage('No differences found between the selected branches.');
					return;
				}

				const filterConfig = await getDiffFilterConfigWithYaml(outputChannel);
				const filterResult = filterDiff(diffResult, filterConfig);
				const filteredDiff = filterResult.filteredDiff;

				if (!filteredDiff || !filteredDiff.trim()) {
					vscode.window.showInformationMessage('All changes were filtered out (lock files, build outputs, etc.).');
					return;
				}

				const filesList = await runGitCommand(repoPath, ['diff', '--name-only', `${fromRef}...${toRef}`]);
				const filesArray = filesList.trim().split('\n').filter(Boolean);

				progress.report({ message: 'Gathering context files...' });

				let contextSection = '';
				const ctxConfig = getContextGatheringConfig();
				if (ctxConfig.enabled) {
					try {
						const bundle = await gatherContext(filteredDiff, ctxConfig, outputChannel);
						if (bundle && bundle.files.length > 0) {
							contextSection = '\n' + formatContextForPrompt(bundle);
						}
					} catch (err) {
						outputChannel.appendLine(`[Copy Branch Diff] Context gathering error: ${err}`);
					}
				}

				if (token.isCancellationRequested) { return; }

				const clipboardContent = buildBranchDiffClipboardContent(fromRef, toRef, filesArray, filteredDiff, contextSection || undefined);

				await vscode.env.clipboard.writeText(clipboardContent);
				vscode.window.showInformationMessage(
					`Copied diff (${filesArray.length} file${filesArray.length === 1 ? '' : 's'}) between ${fromRef} and ${toRef} to clipboard.`
				);
				vscode.window.setStatusBarMessage('$(clippy) Branch diff copied to clipboard — paste into any LLM chat', 5000);
			});
		} catch (error) {
			handleError(error, 'Failed to copy branch diff.');
		}
	});

	const generateCommitMessageCommand = vscode.commands.registerCommand('ollama-code-review.generateCommitMessage', async (scmRepo?: any) => {
		try {
			const gitAPI = getGitAPI();
			if (!gitAPI) { return; }
			let repo: any;
			if (scmRepo) {
				repo = scmRepo;
			} else {
				repo = await selectRepository(gitAPI);
			}

			const repoPath = repo.rootUri.fsPath;
			const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);

			if (!diffResult || !diffResult.trim()) {
				vscode.window.showInformationMessage('No staged changes to create a commit message from.');
				return;
			}

			// Resolve Jira project code scoped to this specific repo folder.
			// Passing repo.rootUri allows ensureProjectCode to read/write the
			// per-folder .vscode/settings.json, enabling different codes across
			// multi-root workspaces. Falls back to global if the URI isn't part
			// of a known WorkspaceFolder.
			const projectCode = await ensureProjectCode(repo.rootUri);
			let ticketId: string | undefined;
			if (projectCode) {
				ticketId = await resolveTicketId(repoPath, projectCode);
			}

			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: "Ollama",
				cancellable: true
			}, async (progress, token) => {
				progress.report({ message: "Generating commit message..." });

				const commitMessage = await getOllamaCommitMessage(diffResult, repo.inputBox.value?.trim(), ticketId);
				if (token.isCancellationRequested) { return; }

				if (commitMessage === 'PROMPT_COPIED') {
					return;
				}

				if (commitMessage) {
					repo.inputBox.value = commitMessage;
					vscode.window.showInformationMessage('Commit message generated and populated!');
				} else {
					vscode.window.showErrorMessage('Failed to generate commit message.');
				}
			});

		} catch (error) {
			handleError(error, "Failed to generate commit message.");
		}
	});

	// Put this inside the activate function, replacing the old suggestRefactoringCommand
	const suggestRefactoringCommand = vscode.commands.registerCommand('ollama-code-review.suggestRefactoring', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showInformationMessage('No active editor found.');
			return;
		}

		const selection = editor.selection;
		const selectedText = editor.document.getText(selection);

		if (selection.isEmpty || !selectedText.trim()) {
			vscode.window.showInformationMessage('Please select a code snippet to get a suggestion.');
			return;
		}

		// Define unique URIs for our virtual documents. A timestamp ensures they are new each time.
		const timestamp = new Date().getTime();
		const originalUri = vscode.Uri.parse(`ollama-suggestion:original/${path.basename(editor.document.fileName)}?ts=${timestamp}`);
		const suggestedUri = vscode.Uri.parse(`ollama-suggestion:suggestion/${path.basename(editor.document.fileName)}?ts=${timestamp}`);

		try {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Window,
				title: "Ollama: Getting suggestion...",
				cancellable: true
			}, async (progress, token) => {
				const languageId = editor.document.languageId;
				const rawSuggestion = await getOllamaSuggestion(selectedText, languageId);
				if (token.isCancellationRequested) { return; }

				const parsed = parseSuggestion(rawSuggestion);

				if (!parsed) {
					vscode.window.showErrorMessage('Ollama returned a response in an unexpected format.');
					outputChannel.appendLine("--- Unexpected Ollama Response ---");
					outputChannel.appendLine(rawSuggestion);
					outputChannel.show();
					return;
				}

				const { code: suggestedCode, explanation } = parsed;

				// Set the content for our virtual documents via the provider
				suggestionProvider.setContent(originalUri, selectedText);
				suggestionProvider.setContent(suggestedUri, suggestedCode);

				const diffTitle = `Ollama Suggestion for ${path.basename(editor.document.fileName)}`;

				// Execute the built-in diff command
				vscode.commands.executeCommand('vscode.diff', originalUri, suggestedUri, diffTitle, {
					preview: true, // Show in a peek view, not a new editor tab
					viewColumn: vscode.ViewColumn.Beside, // Prefer showing beside the current editor
				});

				// Use a non-modal message for actions, now including the explanation.
				const userChoice = await vscode.window.showInformationMessage(
					explanation,
					{ modal: false }, // Explicitly non-modal
					"Apply Suggestion",
					"Dismiss"
				);

				if (userChoice === "Apply Suggestion") {
					editor.edit(editBuilder => {
						editBuilder.replace(selection, suggestedCode);
					});
					vscode.window.showInformationMessage('Suggestion applied!');
				}
			});
		} catch (error) {
			handleError(error, "Failed to get suggestion.");
		} finally {
			// CRITICAL: Always clean up the virtual document content to free memory.
			suggestionProvider.deleteContent(originalUri);
			suggestionProvider.deleteContent(suggestedUri);
		}
	});

	const integrationCommands = registerIntegrationCommands({
		commandContext,
		getGitAPI,
		runReview,
		onError: handleError,
	});

	// F-009: RAG-Enhanced Reviews — initialise vector store (workspace-scoped)
	const ragStoragePath = resolveRagStoragePath(context);
	ragVectorStore = new JsonVectorStore(ragStoragePath);
	outputChannel.appendLine(`[RAG] Vector store loaded: ${ragVectorStore.chunkCount} chunks (storage: ${ragStoragePath})`);

	const [indexCodebaseCommand, clearRagIndexCommand] = registerRagCommands({
		extensionContext: context,
		outputChannel,
		getRagVectorStore: () => ragVectorStore,
		setRagVectorStore: store => { ragVectorStore = store; },
		getRagUseOllamaEmbeddings: () => ragUseOllamaEmbeddings,
		setRagUseOllamaEmbeddings: value => { ragUseOllamaEmbeddings = value; },
	});

	// F-014: Pre-Commit Guard — status bar item
	const guardStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);
	guardStatusBarItem.command = 'ollama-code-review.togglePreCommitGuard';
	function updateGuardStatusBar() {
		const gitAPI = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1);
		const repo = gitAPI?.repositories?.[0];
		if (repo) {
			const installed = isHookInstalled(repo.rootUri.fsPath);
			guardStatusBarItem.text = installed ? '$(shield) Guard ON' : '$(shield) Guard OFF';
			guardStatusBarItem.tooltip = installed
				? 'Ollama Pre-Commit Guard is active — click to disable'
				: 'Ollama Pre-Commit Guard is inactive — click to enable';
			guardStatusBarItem.show();
		} else {
			guardStatusBarItem.hide();
		}
	}
	updateGuardStatusBar();

	// F-014: Toggle Pre-Commit Guard command
	const togglePreCommitGuardCommand = vscode.commands.registerCommand(
		'ollama-code-review.togglePreCommitGuard',
		async () => {
			try {
				const gitAPI = getGitAPI();
				if (!gitAPI) { return; }
				const repo = await selectRepository(gitAPI);
				if (!repo) {
					vscode.window.showInformationMessage('No Git repository found.');
					return;
				}
				const repoPath = repo.rootUri.fsPath;

				if (isHookInstalled(repoPath)) {
					const result = uninstallHook(repoPath);
					if (result.success) {
						vscode.window.showInformationMessage('Pre-commit guard disabled.');
						outputChannel.appendLine('[Pre-Commit Guard] Hook removed.');
					} else {
						vscode.window.showWarningMessage(result.message);
					}
				} else {
					const result = installHook(repoPath);
					if (result.success) {
						vscode.window.showInformationMessage(
							'Pre-commit guard enabled. Use "Ollama: Review & Commit" to commit with AI review.'
						);
						outputChannel.appendLine('[Pre-Commit Guard] Hook installed.');
					} else {
						vscode.window.showWarningMessage(result.message);
					}
				}
				updateGuardStatusBar();
			} catch (error) {
				handleError(error, 'Failed to toggle pre-commit guard.');
			}
		}
	);

	// F-016: Review Quality Score — status bar item (priority 97, just left of guard)
	scoreStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 97);
	scoreStatusBarItem.command = 'ollama-code-review.showReviewHistory';
	scoreStatusBarItem.tooltip = 'Review Quality Score — click to view history';
	// Restore the last known score if one has already been persisted.

	// Set global storage path for score persistence
	extensionGlobalStoragePath = context.globalStorageUri.fsPath;
	restoreScoreStatusBar(extensionGlobalStoragePath);
	// F-048: Restore the last review's findings + annotations across restarts.
	void restoreLastReviewFindings(context);

	const [showReviewHistoryCommand, showAnalyticsDashboardCommand] = registerReviewHistoryCommands(context);
	context.subscriptions.push(showReviewHistoryCommand, scoreStatusBarItem);

	context.subscriptions.push(showAnalyticsDashboardCommand);

	// F-047: Review Coverage & Staleness Tracking
	reviewCoverageProvider = new ReviewCoverageProvider(() => extensionGlobalStoragePath);
	const coverageTreeView = vscode.window.createTreeView('ai-review.coverage', {
		treeDataProvider: reviewCoverageProvider,
		showCollapseAll: true,
	});
	context.subscriptions.push(coverageTreeView);
	void reviewCoverageProvider.refresh();

	const [
		refreshReviewCoverageCommand,
		copyReviewCoverageSummaryCommand,
		openCoverageFileCommand,
		reviewCoverageFileCommand,
		restoreCoverageReviewCommand,
	] = registerReviewCoverageCommands(() => reviewCoverageProvider);

	context.subscriptions.push(
		refreshReviewCoverageCommand,
		copyReviewCoverageSummaryCommand,
		openCoverageFileCommand,
		reviewCoverageFileCommand,
		restoreCoverageReviewCommand,
	);

	// F-050: Code Health Regression Guard — Tree View & Commands
	codeHealthTreeProvider = new CodeHealthTreeProvider(() => extensionGlobalStoragePath);
	const codeHealthTreeView = vscode.window.createTreeView('ai-review.code-health', {
		treeDataProvider: codeHealthTreeProvider,
		showCollapseAll: true,
	});
	context.subscriptions.push(codeHealthTreeView);
	codeHealthTreeProvider.refresh();

	const [
		showCodeHealthCommand,
		refreshCodeHealthCommand,
		copyCodeHealthSummaryCommand,
		openHealthFileCommand,
	] = registerCodeHealthCommands(() => codeHealthTreeProvider);

	context.subscriptions.push(
		showCodeHealthCommand,
		refreshCodeHealthCommand,
		copyCodeHealthSummaryCommand,
		openHealthFileCommand,
	);

	// F-043: Auto-Review on Save — Background Code Quality Monitor
	const autoReviewManager = AutoReviewManager.create(
		context,
		// Review callback: reuse the existing file review pipeline (no UI panel).
		(content: string, label: string) => getOllamaFileReview(content, label, context),
		// Annotations callback: apply inline decorations for the file's findings.
		(reviewText: string, pseudoDiff: string) => {
			const annotCfg = getAnnotationsConfig();
			if (annotCfg.enabled) {
				ReviewDecorationsManager.getInstance().applyFromReview(reviewText, pseudoDiff);
			}
		},
		outputChannel,
	);

	// Phase 1-4: Impact Graph Agent Initialization
	const depRegistry = DependencyRegistry.getInstance();
	depRegistry.setOutputChannel(outputChannel);
	void depRegistry.indexWorkspace(); // Initial background indexing

	const impactStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 94);
	impactStatusBarItem.tooltip = 'Impact Graph: Number of downstream files importing this file';
	context.subscriptions.push(impactStatusBarItem);

	function updateImpactStatusBar(uri: vscode.Uri, signatureChange: boolean = false) {
		const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
		if (!workspaceFolder) {
			impactStatusBarItem.hide();
			return;
		}
		const relPath = toRelativePath(uri, workspaceFolder.uri);
		const importers = depRegistry.getImporters(relPath);
		if (importers.length > 0) {
			const warning = signatureChange ? ' ⚠️ (API Change)' : '';
			impactStatusBarItem.text = `$(graph) ${importers.length} Impact${importers.length > 1 ? 's' : ''}${warning}`;
			impactStatusBarItem.backgroundColor = signatureChange ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
			impactStatusBarItem.command = signatureChange ? 'ollama-code-review.showImpactedFiles' : undefined;
			impactStatusBarItem.show();
		} else {
			impactStatusBarItem.hide();
		}
	}

	// Internal state for signature checks
	const signatureStates = new Map<string, string>(); // relPath -> hash

	const showImpactedFilesCommand = vscode.commands.registerCommand('ollama-code-review.showImpactedFiles', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) { return; }
		const workspaceFolder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
		if (!workspaceFolder) { return; }
		const relPath = toRelativePath(editor.document.uri, workspaceFolder.uri);
		const importers = depRegistry.getImporters(relPath);

		if (importers.length > 0) {
			outputChannel.appendLine(`\n[Impact Agent] Downstream consumers of ${relPath}:`);
			importers.forEach(imp => outputChannel.appendLine(`  - ${imp}`));
			outputChannel.show();
			vscode.window.showInformationMessage(`Impact Analysis: ${importers.length} files depend on ${path.basename(relPath)}. See Output channel for details.`);
		}
	});
	context.subscriptions.push(showImpactedFilesCommand);

	// Update impact status bar when switching editors
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
		if (editor) {
			updateImpactStatusBar(editor.document.uri);
		} else {
			impactStatusBarItem.hide();
		}
	}));

	// Smart Agentic Listener: Detect signature changes and update registry
	context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(async (doc) => {
		// Only track code files
		if (!/\.(ts|tsx|js|jsx|mts|mjs)$/.test(doc.fileName)) { return; }

		const workspaceFolder = vscode.workspace.getWorkspaceFolder(doc.uri);
		if (!workspaceFolder) { return; }

		const relPath = toRelativePath(doc.uri, workspaceFolder.uri);
		const lastHash = context.globalState.get<string>(`sig_hash_${relPath}`, '');
		const currentContent = doc.getText();
		const currentHash = getSignatureHash(currentContent);

		let hasSigChange = false;
		if (lastHash && lastHash !== currentHash) {
			hasSigChange = true;
			outputChannel.appendLine(`[Impact Agent] Public API signature changed in ${relPath}`);
		}

		// Update registry (Phase 1)
		await depRegistry.handleFileSave(doc.uri);

		// Persist hash for next check
		context.globalState.update(`sig_hash_${relPath}`, currentHash);
		updateImpactStatusBar(doc.uri, hasSigChange);
	}));

	// Initial check for current editor
	if (vscode.window.activeTextEditor) {
		updateImpactStatusBar(vscode.window.activeTextEditor.document.uri);
	}

	const toggleAutoReviewCommand = vscode.commands.registerCommand(
		'ollama-code-review.toggleAutoReview',
		() => {
			const newState = autoReviewManager.toggle();
			vscode.window.showInformationMessage(
				newState
					? 'Auto-Review on Save: ON — files will be reviewed silently after each save.'
					: 'Auto-Review on Save: OFF.',
			);
		},
	);
	context.subscriptions.push(toggleAutoReviewCommand, autoReviewManager);

	// MCP Server instance (initialised in activate() if enabled)
	let isMcpTransitioning = false;

	const mcpStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 95);
	mcpStatusBarItem.command = 'ollama-code-review.toggleMcpServer';

	function updateMcpStatusBar(running: boolean, port: number): void {
		if (running) {
			mcpStatusBarItem.text = `$(plug) MCP :${port}`;
			mcpStatusBarItem.tooltip = `MCP Server running on localhost:${port} — click to stop`;
		} else {
			mcpStatusBarItem.text = '$(plug) MCP OFF';
			mcpStatusBarItem.tooltip = 'MCP Server stopped — click to start';
		}
		mcpStatusBarItem.show();
	}

	function getAgentFileStore(): AgentFileStore | undefined {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		if (!extensionGlobalStoragePath || !config.get<boolean>('agentPersistence.enabled', false)) {
			return undefined;
		}
		if (!agentFileStore) {
			agentFileStore = new AgentFileStore(extensionGlobalStoragePath);
		}
		return agentFileStore;
	}

	function getAgentJobManager(): AgentJobManager {
		const jobStore = getAgentFileStore();
		if (!agentJobManager) {
			agentJobManager = createVsCodeAgentJobRuntime({ jobStore, postApplyVerificationEnabled: true });
		} else {
			agentJobManager.setJobStore(jobStore);
		}
		return agentJobManager;
	}

	async function startMcpServer(): Promise<void> {
		if (mcpServerInstance) {
			return;
		}
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const port = config.get<number>('mcp.port', 19840);
		mcpServerInstance = createMcpServer(port, {
			agentJobs: getAgentJobManager(),
			getEvaluationRuns: createEvaluationRunProvider(
				undefined,
				() => getAgentFileStore()?.loadEvaluationRuns() ?? [],
			),
		});
		try {
			await mcpServerInstance.start();
			updateMcpStatusBar(true, port);
			outputChannel.appendLine(`[MCP] Server started on http://127.0.0.1:${port}/mcp`);
		} catch (err: unknown) {
			mcpServerInstance = undefined;
			updateMcpStatusBar(false, port);
			throw err;
		}
	}

	async function stopMcpServer(): Promise<void> {
		if (!mcpServerInstance) {
			return;
		}
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const port = config.get<number>('mcp.port', 19840);
		try {
			if (mcpServerInstance.isRunning()) {
				await mcpServerInstance.stop();
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			outputChannel.appendLine(`[MCP] Error during stop: ${msg}`);
			throw err;
		} finally {
			mcpServerInstance = undefined;
			updateMcpStatusBar(false, port);
			outputChannel.appendLine(`[MCP] Server stopped`);
		}
	}

	// Initial activation sync
	const initialMcpEnabled = vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('mcp.enabled', false);
	if (initialMcpEnabled) {
		startMcpServer().catch((err: unknown) => {
			const msg = err instanceof Error ? err.message : String(err);
			outputChannel.appendLine(`[MCP] Failed to start on activation: ${msg}`);
			vscode.window.showErrorMessage(`MCP Server failed to start: ${msg}`);
		});
	} else {
		const port = vscode.workspace.getConfiguration('ollama-code-review').get<number>('mcp.port', 19840);
		updateMcpStatusBar(false, port);
	}

	const toggleMcpServerCommand = vscode.commands.registerCommand(
		'ollama-code-review.toggleMcpServer',
		async () => {
			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const currentState = config.get<boolean>('mcp.enabled', false);
			try {
				// Only update the config; let the onDidChangeConfiguration listener handle the start/stop logic
				await config.update('mcp.enabled', !currentState, vscode.ConfigurationTarget.Global);
				const action = !currentState ? 'started' : 'stopped';
				vscode.window.showInformationMessage(`MCP Server ${action}.`);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				outputChannel.appendLine(`[MCP] Error toggling setting: ${msg}`);
				vscode.window.showErrorMessage(`Failed to toggle MCP server setting: ${msg}`);
			}
		},
	);
	const configureMcpSecurityCommand = vscode.commands.registerCommand(
		'ollama-code-review.configureMcpSecurity',
		async () => {
			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const hasToken = !!(await getCredential('mcp.authToken', config));
			const token = await vscode.window.showInputBox({
				prompt: hasToken
					? 'Enter a new MCP token to replace the securely stored token'
					: 'Enter a shared MCP token to store in VS Code SecretStorage',
				password: true,
				ignoreFocusOut: true,
			});
			if (token === undefined) {
				return;
			}
			if (!token.trim()) {
				vscode.window.showWarningMessage('MCP token cannot be empty. Browser clients and write tools require a token.');
				return;
			}
			await storeCredential(context, 'mcp.authToken', token);
			vscode.window.showInformationMessage('MCP auth token saved to VS Code SecretStorage.');
		},
	);
	context.subscriptions.push(toggleMcpServerCommand, configureMcpSecurityCommand, mcpStatusBarItem);

	// Watch for MCP configuration changes
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(async (e) => {
			const enabledChanged = e.affectsConfiguration('ollama-code-review.mcp.enabled');
			const writeToolsChanged = e.affectsConfiguration('ollama-code-review.mcp.allowWriteTools');
			if (e.affectsConfiguration('ollama-code-review.agentPersistence')) {
				agentJobManager?.setJobStore(getAgentFileStore());
			}
			if (!enabledChanged && !writeToolsChanged) {
				return;
			}
			if (isMcpTransitioning) {
				return;
			}
			isMcpTransitioning = true;
			try {
				const config = vscode.workspace.getConfiguration('ollama-code-review');
				const enabled = config.get<boolean>('mcp.enabled', false);
				const isRunning = !!mcpServerInstance?.isRunning();

				if (!writeToolsChanged && enabled === isRunning) {
					return;
				}

				if (writeToolsChanged && isRunning) {
					await stopMcpServer();
				}
				if (enabled) {
					await startMcpServer();
				} else {
					await stopMcpServer();
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				outputChannel.appendLine(`[MCP] Error handling configuration change: ${msg}`);
				vscode.window.showErrorMessage(`MCP Server configuration sync failed: ${msg}`);
			} finally {
				isMcpTransitioning = false;
			}
		})
	);

	// Ensure MCP server is stopped on extension deactivation
	context.subscriptions.push(
		new vscode.Disposable(() => {
			if (mcpServerInstance) {
				// stop() is async, but we fire and forget or log on dispose
				mcpServerInstance.stop().catch(err => {
					console.error('[MCP] Failed to stop server on dispose', err);
				});
				mcpServerInstance = undefined;
			}
		})
	);

	// F-029: Toggle Review Annotations command
	const toggleAnnotationsCommand = vscode.commands.registerCommand(
		'ollama-code-review.toggleAnnotations',
		() => {
			const manager = ReviewDecorationsManager.getInstance();
			const visible = manager.toggleAnnotations();
			vscode.window.showInformationMessage(`Review annotations ${visible ? 'shown' : 'hidden'}.`);
		}
	);
	context.subscriptions.push(toggleAnnotationsCommand);

	// F-029: Clear Review Annotations command
	const clearAnnotationsCommand = vscode.commands.registerCommand(
		'ollama-code-review.clearAnnotations',
		() => {
			ReviewDecorationsManager.getInstance().clearAll();
			vscode.window.showInformationMessage('Review annotations cleared.');
		}
	);
	context.subscriptions.push(clearAnnotationsCommand);

	// F-019: Batch / Legacy Code Review — Review File command
	const reviewFileCommand = vscode.commands.registerCommand(
		'ollama-code-review.reviewFile',
		async (uri?: vscode.Uri) => {
			const fileUri = uri ?? vscode.window.activeTextEditor?.document.uri;
			if (!fileUri) {
				vscode.window.showWarningMessage('Open a file or right-click a file in the Explorer to review it.');
				return;
			}
			try {
				const bytes = await vscode.workspace.fs.readFile(fileUri);
				const content = Buffer.from(bytes).toString('utf-8');
				const relativePath = vscode.workspace.asRelativePath(fileUri);
				const maxKb = vscode.workspace.getConfiguration('ollama-code-review').get<number>('batch.maxFileSizeKb', 100);
				if (content.length > maxKb * 1024) {
					vscode.window.showWarningMessage(`File is larger than ${maxKb} KB. Only the first ${maxKb} KB will be reviewed.`);
				}
				const truncated = content.slice(0, maxKb * 1024);
				await runFileReview(truncated, `[File Review: ${relativePath}]`, context, 'file', [relativePath]);
			} catch (error) {
				handleError(error, 'Failed to review file.');
			}
		}
	);
	context.subscriptions.push(reviewFileCommand);

	// Explain File with Imports — reads file + all local imports, sends to AI for explanation
	const explainFileWithImportsCommand = vscode.commands.registerCommand(
		'ollama-code-review.explainFileWithImports',
		async (uri?: vscode.Uri) => {
			const fileUri = uri ?? vscode.window.activeTextEditor?.document.uri;
			if (!fileUri) {
				vscode.window.showWarningMessage('Open a file or right-click a file in the Explorer to explain it.');
				return;
			}

			const workspaceFolders = vscode.workspace.workspaceFolders;
			if (!workspaceFolders || workspaceFolders.length === 0) {
				vscode.window.showWarningMessage('No workspace folder open.');
				return;
			}
			const workspaceRoot = workspaceFolders[0].uri;

			try {
				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Explain File with Imports',
					cancellable: true,
				}, async (progress, token) => {
					progress.report({ message: 'Reading file and resolving imports...' });

					// Read the main file
					const noLimits = vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('copyWithImports.noLimits', false);
					const perFileLimit = noLimits ? 0 : IMPORT_PER_FILE_LIMIT;
					const totalBudget = noLimits ? Number.MAX_SAFE_INTEGER : IMPORT_TOTAL_BUDGET;
					const maxDepth = noLimits ? 10 : IMPORT_MAX_DEPTH;

					const mainContent = await readFileContent(fileUri, perFileLimit);
					if (!mainContent) {
						vscode.window.showWarningMessage('Could not read the file.');
						return;
					}

					const relativePath = vscode.workspace.asRelativePath(fileUri);
					const budget = { remaining: totalBudget - mainContent.length };
					const visited = new Set<string>();

					// Use the monorepo resolver from AutoReviewManager if available,
					// otherwise create a fresh one so cross-package imports are followed.
					const existingManager = AutoReviewManager.getInstance();
					const resolver = existingManager?.resolver ?? new MonorepoResolver();

					// Recursively resolve imports (monorepo-aware)
					const importedFiles = await resolveImportsRecursively(
						fileUri, workspaceRoot, visited, 0, budget, resolver, perFileLimit, maxDepth,
					);

					if (token.isCancellationRequested) { return; }

					// Build combined content
					let bundled = `=== Main File: ${relativePath} ===\n${mainContent}\n`;
					for (const imp of importedFiles) {
						bundled += `\n=== Imported: ${imp.relativePath} ===\n${imp.content}\n`;
					}

					const fileCount = importedFiles.length;
					progress.report({
						message: `Resolved ${fileCount} import(s). Asking AI for explanation...`,
					});

					// Detect language from file extension
					const ext = path.extname(fileUri.fsPath).slice(1);
					const langMap: Record<string, string> = {
						ts: 'typescript', tsx: 'typescriptreact',
						js: 'javascript', jsx: 'javascriptreact',
						py: 'python', go: 'go', java: 'java',
						php: 'php', rb: 'ruby', cs: 'csharp',
						cpp: 'cpp', c: 'c', rs: 'rust',
					};
					const languageId = langMap[ext] ?? ext;

					const explanation = await getFileWithImportsExplanation(bundled, relativePath, languageId);
					if (token.isCancellationRequested) { return; }

					ExplainCodePanel.createOrShow(bundled, explanation, languageId);
				});
			} catch (error) {
				handleError(error, 'Failed to explain file with imports.');
			}
		}
	);
	context.subscriptions.push(explainFileWithImportsCommand);

	const copyFileWithImportsCommand = vscode.commands.registerCommand(
		'ollama-code-review.copyFileWithImports',
		async (uri?: vscode.Uri) => {
			const fileUri = uri ?? vscode.window.activeTextEditor?.document.uri;
			if (!fileUri) {
				vscode.window.showWarningMessage('Open a file or right-click a file in the Explorer to copy it.');
				return;
			}

			const workspaceFolders = vscode.workspace.workspaceFolders;
			if (!workspaceFolders || workspaceFolders.length === 0) {
				vscode.window.showWarningMessage('No workspace folder open.');
				return;
			}
			const workspaceRoot = workspaceFolders[0].uri;

			try {
				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Bundling File and Imports...',
					cancellable: true,
				}, async (progress, token) => {
					// 1. Read main file
					const noLimits = vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('copyWithImports.noLimits', false);
					const perFileLimit = noLimits ? 0 : IMPORT_PER_FILE_LIMIT;
					const totalBudget = noLimits ? Number.MAX_SAFE_INTEGER : IMPORT_TOTAL_BUDGET;
					const maxDepth = noLimits ? 10 : IMPORT_MAX_DEPTH;

					const mainContent = await readFileContent(fileUri, perFileLimit);
					if (!mainContent) {
						vscode.window.showWarningMessage('Could not read the file.');
						return;
					}

					const relativePath = vscode.workspace.asRelativePath(fileUri);
					const budget = { remaining: totalBudget - mainContent.length };
					const visited = new Set<string>();

					// Use the monorepo resolver from AutoReviewManager if available,
					// otherwise create a fresh one so cross-package imports are followed.
					const existingManager = AutoReviewManager.getInstance();
					const resolver = existingManager?.resolver ?? new MonorepoResolver();

					// 2. Resolve imports recursively (monorepo-aware)
					const importedFiles = await resolveImportsRecursively(
						fileUri, workspaceRoot, visited, 0, budget, resolver, perFileLimit, maxDepth,
					);

					if (token.isCancellationRequested) { return; }

					// 3. Format the bundle
					let bundled = `=== Main File: ${relativePath} ===\n${mainContent}\n`;
					for (const imp of importedFiles) {
						bundled += `\n=== Imported: ${imp.relativePath} ===\n${imp.content}\n`;
					}

					// 4. Copy to Clipboard
					await vscode.env.clipboard.writeText(bundled);

					vscode.window.showInformationMessage(
						`Copied ${relativePath} and ${importedFiles.length} imports to clipboard!`
					);
				});
			} catch (error) {
				handleError(error, 'Failed to copy file with imports.');
			}
		}
	);
	context.subscriptions.push(copyFileWithImportsCommand);

	const copySelectedFilesForLLMCommand = vscode.commands.registerCommand(
		'ollama-code-review.copySelectedFilesForLLM',
		async (uri?: vscode.Uri, selectedUris?: vscode.Uri[]) => {
			const candidates = selectedUris?.length
				? selectedUris
				: uri
					? [uri]
					: vscode.window.activeTextEditor?.document.uri
						? [vscode.window.activeTextEditor.document.uri]
						: [];

			if (candidates.length === 0) {
				vscode.window.showWarningMessage('Select one or more files in the Explorer to copy them for an LLM.');
				return;
			}

			try {
				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Copying Selected Files...',
					cancellable: true,
				}, async (progress, token) => {
					const bundle = await buildSelectedFilesClipboardBundle(candidates, { progress, token });
					if (token.isCancellationRequested) { return; }

					if (bundle.fileCount === 0) {
						vscode.window.showWarningMessage('No readable files were selected.');
						return;
					}

					await vscode.env.clipboard.writeText(bundle.content);
					vscode.window.showInformationMessage(
						`Copied ${bundle.fileCount} file${bundle.fileCount === 1 ? '' : 's'} to clipboard for LLM.`
					);
				});
			} catch (error) {
				handleError(error, 'Failed to copy selected files.');
			}
		}
	);
	context.subscriptions.push(copySelectedFilesForLLMCommand);

	// Copy Function with Imports — uses smart context BFS call-graph traversal + monorepo resolver
	const copyFunctionWithImportsCommand = vscode.commands.registerCommand(
		'ollama-code-review.copyFunctionWithImports',
		async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				vscode.window.showWarningMessage('Open a file and place cursor inside a function to copy it.');
				return;
			}

			const workspaceFolders = vscode.workspace.workspaceFolders;
			if (!workspaceFolders || workspaceFolders.length === 0) {
				vscode.window.showWarningMessage('No workspace folder open.');
				return;
			}
			const workspaceRoot = workspaceFolders[0].uri;
			const position = editor.selection.active;

			try {
				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Bundling Function and Imports...',
					cancellable: true,
				}, async (progress, token) => {
					progress.report({ message: 'Detecting function and traversing call graph...' });

					if (token.isCancellationRequested) { return; }

					// Use the monorepo resolver from AutoReviewManager if available,
					// otherwise create a fresh one for this operation.
					const existingManager = AutoReviewManager.getInstance();
					const resolver = existingManager?.resolver ?? new MonorepoResolver();

					const result = await buildFunctionContext(
						editor.document.uri,
						position,
						{ resolver, workspaceRoot: workspaceRoot.fsPath },
					);

					if (token.isCancellationRequested) { return; }

					if (!result.target) {
						vscode.window.showWarningMessage('No function found at cursor position. Place your cursor inside a function.');
						return;
					}

					// Format the bundle for clipboard.
					const target = result.target;
					const deps = result.entries.filter(e => e.depth > 0);

					let bundled = `=== Function: ${target.name} (from ${target.relativePath}) ===\n`;

					if (result.imports.length > 0) {
						bundled += `\n// Imports:\n${result.imports.join('\n')}\n\n`;
					}

					bundled += `${target.body}\n`;

					for (const dep of deps) {
						bundled += `\n=== Called: ${dep.name} (from ${dep.relativePath}, depth ${dep.depth}) ===\n${dep.body}\n`;
					}

					if (result.budgetExhausted) {
						bundled += '\n// … additional called functions omitted (budget reached)\n';
					}

					await vscode.env.clipboard.writeText(bundled);

					vscode.window.showInformationMessage(
						`Copied function "${target.name}" and ${deps.length} dependency function(s) to clipboard!`
					);
				});
			} catch (error) {
				handleError(error, 'Failed to copy function with imports.');
			}
		}
	);
	context.subscriptions.push(copyFunctionWithImportsCommand);

	// F-028: Semantic Version Bump Advisor — analyze staged diff and suggest MAJOR/MINOR/PATCH
	const suggestVersionBumpCommand = vscode.commands.registerCommand(
		'ollama-code-review.suggestVersionBump',
		async () => {
			try {
				const gitAPI = getGitAPI();
				if (!gitAPI) { return; }
				const repo = await selectRepository(gitAPI);
				if (!repo) { return; }
				const repoPath = repo.rootUri.fsPath;

				// Collect staged diff, fallback to HEAD diff if nothing staged
				let diff = await runGitCommand(repoPath, ['diff', '--staged']);
				let diffSource = 'staged changes';
				if (!diff || !diff.trim()) {
					diff = await runGitCommand(repoPath, ['diff', 'HEAD']);
					diffSource = 'uncommitted changes (HEAD)';
				}
				if (!diff || !diff.trim()) {
					vscode.window.showInformationMessage(
						'No changes found. Stage or modify files before requesting a version bump suggestion.'
					);
					return;
				}

				// Try to read current version from the nearest package.json in workspace
				let currentVersion = 'unknown';
				const pkgUris = await vscode.workspace.findFiles(
					new vscode.RelativePattern(repo.rootUri, 'package.json'),
					'**/node_modules/**',
					1
				);
				if (pkgUris.length > 0) {
					try {
						const raw = await vscode.workspace.fs.readFile(pkgUris[0]);
						const pkg = JSON.parse(Buffer.from(raw).toString('utf8'));
						if (pkg.version) { currentVersion = pkg.version; }
					} catch { /* ignore parse errors */ }
				}

				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Suggest Version Bump',
					cancellable: true,
				}, async (progress, token) => {
					progress.report({ message: `Analyzing ${diffSource}...` });

					const cfg = vscode.workspace.getConfiguration('ollama-code-review');
					const model = getOllamaModel(cfg);
					const endpoint = cfg.get<string>('endpoint', 'http://localhost:11434/api/generate');
					const temperature = cfg.get<number>('temperature', 0);

					const VERSION_BUMP_PROMPT = `You are a semantic versioning expert. Analyze the following git diff and determine the appropriate semantic version bump type based on the Semantic Versioning specification (semver.org).

Current version: ${currentVersion}

Rules:
- MAJOR: Breaking changes (removed APIs, changed function signatures, renamed exports, behavior changes that break existing usage)
- MINOR: New features added in a backwards-compatible manner (new functions, new optional parameters, new exports)
- PATCH: Backwards-compatible bug fixes, performance improvements, documentation, refactoring with no API changes

Respond ONLY in this exact JSON format (no markdown, no explanation outside the JSON):
{
  "bump": "MAJOR" | "MINOR" | "PATCH",
  "suggestedVersion": "<new semver string>",
  "confidence": "HIGH" | "MEDIUM" | "LOW",
  "reasons": ["<reason 1>", "<reason 2>", ...],
  "breakingChanges": ["<breaking change description>"] or [],
  "newFeatures": ["<feature description>"] or [],
  "bugFixes": ["<fix description>"] or []
}

Git diff to analyze:
---
${diff.slice(0, 12000)}
---`;

					const response = await callAIProvider(VERSION_BUMP_PROMPT, cfg, model, endpoint, temperature);
					if (token.isCancellationRequested) { return; }

					// Parse the JSON response
					let parsed: {
						bump: 'MAJOR' | 'MINOR' | 'PATCH';
						suggestedVersion: string;
						confidence: 'HIGH' | 'MEDIUM' | 'LOW';
						reasons: string[];
						breakingChanges: string[];
						newFeatures: string[];
						bugFixes: string[];
					} | null = null;

					try {
						// Extract JSON from response (model may wrap in markdown fences)
						const jsonMatch = response.match(/\{[\s\S]*\}/);
						if (jsonMatch) {
							parsed = JSON.parse(jsonMatch[0]);
						}
					} catch { /* fall through to raw display */ }

					if (!parsed) {
						// Fallback: show raw response
						vscode.window.showInformationMessage(
							`Version Bump Analysis:\n${response}`,
							{ modal: true }
						);
						return;
					}

					const bumpEmoji = parsed.bump === 'MAJOR' ? '🔴' : parsed.bump === 'MINOR' ? '🟡' : '🟢';
					const confidenceLabel = parsed.confidence === 'HIGH' ? 'High confidence' : parsed.confidence === 'MEDIUM' ? 'Medium confidence' : 'Low confidence';

					// Build summary message
					let summary = `${bumpEmoji} **${parsed.bump}** bump recommended\n`;
					summary += `📦 ${currentVersion} → **${parsed.suggestedVersion}**  (${confidenceLabel})\n\n`;

					if (parsed.breakingChanges.length > 0) {
						summary += `**Breaking Changes:**\n${parsed.breakingChanges.map(b => `• ${b}`).join('\n')}\n\n`;
					}
					if (parsed.newFeatures.length > 0) {
						summary += `**New Features:**\n${parsed.newFeatures.map(f => `• ${f}`).join('\n')}\n\n`;
					}
					if (parsed.bugFixes.length > 0) {
						summary += `**Bug Fixes:**\n${parsed.bugFixes.map(f => `• ${f}`).join('\n')}\n\n`;
					}
					if (parsed.reasons.length > 0) {
						summary += `**Reasons:**\n${parsed.reasons.map(r => `• ${r}`).join('\n')}`;
					}

					outputChannel.appendLine('\n[Version Bump Advisor] ' + '='.repeat(50));
					outputChannel.appendLine(summary.replace(/\*\*/g, ''));
					outputChannel.appendLine('='.repeat(51));
					outputChannel.show(true);

					// Offer to apply the version bump if a package.json was found
					const actions: string[] = ['Copy Version', 'View Details'];
					if (pkgUris.length > 0 && parsed.suggestedVersion && parsed.suggestedVersion !== 'unknown') {
						actions.unshift(`Apply ${parsed.suggestedVersion}`);
					}

					const shortMsg = `${bumpEmoji} ${parsed.bump}: ${currentVersion} → ${parsed.suggestedVersion} (${confidenceLabel})`;
					const choice = await vscode.window.showInformationMessage(shortMsg, ...actions);

					if (choice === `Apply ${parsed.suggestedVersion}`) {
						try {
							const raw = await vscode.workspace.fs.readFile(pkgUris[0]);
							const pkgText = Buffer.from(raw).toString('utf8');
							const updated = pkgText.replace(
								/"version"\s*:\s*"[^"]*"/,
								`"version": "${parsed.suggestedVersion}"`
							);
							await vscode.workspace.fs.writeFile(
								pkgUris[0],
								Buffer.from(updated, 'utf8')
							);
							vscode.window.showInformationMessage(
								`✅ package.json updated to version ${parsed.suggestedVersion}`
							);
						} catch (e) {
							vscode.window.showErrorMessage(`Failed to update package.json: ${e}`);
						}
					} else if (choice === 'Copy Version') {
						await vscode.env.clipboard.writeText(parsed.suggestedVersion);
						vscode.window.showInformationMessage(`Copied ${parsed.suggestedVersion} to clipboard.`);
					} else if (choice === 'View Details') {
						outputChannel.show(true);
					}
				});
			} catch (error) {
				handleError(error, 'Failed to suggest version bump.');
			}
		}
	);
	context.subscriptions.push(suggestVersionBumpCommand);

	// F-019: Batch / Legacy Code Review — Review Folder command
	const reviewFolderCommand = vscode.commands.registerCommand(
		'ollama-code-review.reviewFolder',
		async (uri?: vscode.Uri) => {
			const folderUri = uri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
			if (!folderUri) {
				vscode.window.showWarningMessage('Open a folder or right-click a folder in the Explorer to review it.');
				return;
			}
			try {
				const cfg = vscode.workspace.getConfiguration('ollama-code-review');
				const includeGlob = cfg.get<string>('batch.includeGlob', '**/*.{ts,js,tsx,jsx,py,go,java,php,rb,cs,cpp,c,h}');
				const excludeGlob = cfg.get<string>('batch.excludeGlob', '**/node_modules/**,**/dist/**,**/build/**,**/out/**');
				const maxKb = cfg.get<number>('batch.maxFileSizeKb', 100);

				const pattern = new vscode.RelativePattern(folderUri, includeGlob);
				const files = await vscode.workspace.findFiles(pattern, `{${excludeGlob}}`, 50);

				if (files.length === 0) {
					vscode.window.showInformationMessage('No matching files found in the selected folder.');
					return;
				}

				const relativeFolderPath = vscode.workspace.asRelativePath(folderUri);
				let combined = '';
				let totalChars = 0;
				const reviewedFiles: string[] = [];
				const budgetChars = maxKb * 1024 * 10; // Allow up to 10× maxKb for folder reviews

				for (const file of files) {
					if (totalChars >= budgetChars) { break; }
					try {
						const bytes = await vscode.workspace.fs.readFile(file);
						const content = Buffer.from(bytes).toString('utf-8').slice(0, maxKb * 1024);
						const rel = vscode.workspace.asRelativePath(file);
						combined += `\n--- ${rel} ---\n${content}\n`;
						reviewedFiles.push(rel);
						totalChars += content.length;
					} catch {
						// Skip unreadable files
					}
				}

				if (!combined.trim()) {
					vscode.window.showInformationMessage('Could not read any files in the selected folder.');
					return;
				}

				await runFileReview(combined.trim(), `[Folder Review: ${relativeFolderPath} — ${reviewedFiles.length} file(s)]`, context, 'folder', reviewedFiles);
			} catch (error) {
				handleError(error, 'Failed to review folder.');
			}
		}
	);
	context.subscriptions.push(reviewFolderCommand);

	// F-019: Batch / Legacy Code Review — Review Selection command
	const reviewSelectionCommand = vscode.commands.registerCommand(
		'ollama-code-review.reviewSelection',
		async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor || editor.selection.isEmpty) {
				vscode.window.showWarningMessage('Select some code first, then run "Review Selection".');
				return;
			}
			const selectedText = editor.document.getText(editor.selection);
			const relativePath = vscode.workspace.asRelativePath(editor.document.uri);
			const startLine = editor.selection.start.line + 1;
			const endLine = editor.selection.end.line + 1;
			await runFileReview(
				selectedText,
				`[Selection Review: ${relativePath} lines ${startLine}–${endLine}]`,
				context,
				'selection',
				[relativePath],
			);
		}
	);
	context.subscriptions.push(reviewSelectionCommand);

	// F-014: Review & Commit command
	const reviewAndCommitCommand = vscode.commands.registerCommand(
		'ollama-code-review.reviewAndCommit',
		async () => {
			try {
				const gitAPI = getGitAPI();
				if (!gitAPI) { return; }
				const repo = await selectRepository(gitAPI);
				if (!repo) {
					vscode.window.showInformationMessage('No Git repository found.');
					return;
				}
				const repoPath = repo.rootUri.fsPath;

				const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);
				if (!diffResult || !diffResult.trim()) {
					vscode.window.showInformationMessage('No staged changes to review and commit.');
					return;
				}

				const guardConfig = getPreCommitGuardConfig();
				const scannerCfgRc = vscode.workspace.getConfiguration('ollama-code-review').get<{ enabled?: boolean; excludePatterns?: string[] }>('secretScanner', {});
				const scannerEnabledRc = scannerCfgRc.enabled ?? true;
				const scannerExcludePatternsRc = scannerCfgRc.excludePatterns ?? [];

				// F-042: Run Secret Scanner before AI review
				if (scannerEnabledRc) {
					const diffForScan = scannerExcludePatternsRc.length > 0
						? filterDiff(diffResult, { ignorePaths: scannerExcludePatternsRc, ignorePatterns: [], maxFileLines: 0, ignoreFormattingOnly: false }).filteredDiff
						: diffResult;
					const secrets = scanDiffForSecrets(diffForScan);
					if (secrets.length > 0) {
						outputChannel.appendLine(`[Pre-Commit Guard] Blocked by Secret Scanner — ${secrets.length} secret(s) found.`);

						// Map secret findings directly into an assessment-like object to trigger the block modal
						const assessment: SeverityAssessment = {
							pass: false,
							threshold: guardConfig.severityThreshold,
							findings: secrets,
							counts: { critical: secrets.length, high: 0, medium: 0, low: 0, info: 0 },
							blockingFindings: secrets
						};

						const action = await vscode.window.showWarningMessage(
							`Pre-commit review BLOCKED (threshold: ${assessment.threshold}).\nFound ${secrets.length} critical secret(s).`,
							{ modal: true },
							'View Review',
							'Bypass & Commit',
							'Cancel'
						);

						if (action === 'Bypass & Commit') {
							createBypassFile(repoPath);
							await performCommit(repo, repoPath);
						} else if (action === 'View Review') {
							// Show the dummy review panel displaying the secrets
							const dummyReviewText = '## 🔴 Secret Scanner Block\n\n' + secrets.map(s => `- **Critical**: ${s.message}\n  - Location: \`${s.file}:${s.line}\`\n  - Suggestion: ${s.suggestion}`).join('\n\n');
							const metrics = getLastPerformanceMetrics();
							OllamaReviewPanel.createOrShow(dummyReviewText, diffResult, context, metrics, undefined, 'Secret Scan');
						}

						return; // Stop the flow
					}
				}

				// Run AI review with progress and timeout
				const review = await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Review & Commit',
					cancellable: true
				}, async (progress, token) => {
					// F-008: Gather multi-file context for Review & Commit
					let rcContextBundle: ContextBundle | undefined;
					const rcCtxConfig = getContextGatheringConfig();
					if (rcCtxConfig.enabled) {
						progress.report({ message: 'Gathering related file context…' });
						try {
							const rcModel = getOllamaModel(vscode.workspace.getConfiguration('ollama-code-review'));
							rcContextBundle = await gatherContext(diffResult, rcCtxConfig, outputChannel, providerRegistry.getContextWindowTokens(rcModel));
						} catch {
							// Non-fatal — continue without context
						}
					}

					progress.report({ message: 'Running AI review on staged changes...' });

					// Phase 2: Impact Integration
					const impactContext = gatherImpactContext(diffResult, outputChannel);

					// Race the review against the configured timeout
					const timeoutMs = guardConfig.timeout * 1000;
					const reviewPromise = getOllamaReview(diffResult, context, rcContextBundle, undefined, impactContext);
					const timeoutPromise = new Promise<null>((resolve) =>
						setTimeout(() => resolve(null), timeoutMs)
					);
					const cancellationPromise = new Promise<null>((resolve) => {
						token.onCancellationRequested(() => resolve(null));
					});

					const result = await Promise.race([reviewPromise, timeoutPromise, cancellationPromise]);

					if (token.isCancellationRequested) {
						return undefined; // User cancelled
					}
					if (result === null) {
						vscode.window.showWarningMessage(
							`AI review timed out after ${guardConfig.timeout}s. You can increase the timeout in settings or commit with --no-verify.`
						);
						return undefined;
					}
					return result as ReviewGenerationResult;
				});

				if (!review) { return; } // Cancelled or timed out
				const reviewText = review.reviewText;

				// Assess severity
				const assessment = assessSeverity(reviewText, diffResult, guardConfig.severityThreshold);
				const summary = formatAssessmentSummary(assessment);

				if (assessment.pass) {
					// Below threshold — show review and offer to commit
					outputChannel.appendLine('[Pre-Commit Guard] Review passed threshold check.');

					const action = await vscode.window.showInformationMessage(
						`Pre-commit review passed (threshold: ${assessment.threshold}).\n${summary}`,
						{ modal: true },
						'Commit',
						'View Review',
						'Cancel'
					);

					if (action === 'Commit') {
						await performCommit(repo, repoPath);
					} else if (action === 'View Review') {
						const metrics = getLastPerformanceMetrics();
						OllamaReviewPanel.createOrShow(reviewText, diffResult, context, metrics, review.structuredReview, review.reviewPrompt);
					}
				} else {
					// Above threshold — show findings, offer options
					outputChannel.appendLine(`[Pre-Commit Guard] Review BLOCKED — ${assessment.blockingFindings.length} finding(s) at or above "${assessment.threshold}".`);

					const action = await vscode.window.showWarningMessage(
						`Pre-commit review found issues:\n${summary}`,
						{ modal: true },
						'View Review',
						'Commit Anyway',
						'Cancel'
					);

					if (action === 'Commit Anyway') {
						await performCommit(repo, repoPath);
					} else if (action === 'View Review') {
						const metrics = getLastPerformanceMetrics();
						OllamaReviewPanel.createOrShow(reviewText, diffResult, context, metrics, review.structuredReview, review.reviewPrompt);
					}
				}
			} catch (error) {
				handleError(error, 'Failed to complete Review & Commit.');
			}
		}
	);

	/** Helper: Perform the actual git commit, creating a bypass file if the hook is installed. */
	async function performCommit(repo: any, repoPath: string) {
		const hookActive = isHookInstalled(repoPath);
		try {
			if (hookActive) {
				createBypassFile(repoPath);
			}
			// Use the SCM input box value as the commit message, or prompt for one
			let commitMessage = repo.inputBox?.value?.trim();
			if (!commitMessage) {
				commitMessage = await vscode.window.showInputBox({
					prompt: 'Enter commit message',
					placeHolder: 'feat: describe your changes',
					ignoreFocusOut: true
				});
			}
			if (!commitMessage) {
				removeBypassFile(repoPath);
				return; // User cancelled
			}

			await runGitCommand(repoPath, ['commit', '-m', commitMessage]);
			// Clear the SCM input box after successful commit
			if (repo.inputBox) {
				repo.inputBox.value = '';
			}
			vscode.window.showInformationMessage('Changes committed successfully.');
			outputChannel.appendLine(`[Pre-Commit Guard] Committed: ${commitMessage}`);
		} catch (error) {
			handleError(error, 'Commit failed.');
		} finally {
			if (hookActive) {
				removeBypassFile(repoPath);
			}
		}
	}

	// F-007: Agentic Multi-Step Review command
	const agentReviewCommand = vscode.commands.registerCommand(
		'ollama-code-review.agentReview',
		async () => {
			try {
				const gitAPI = getGitAPI();
				if (!gitAPI) { return; }
				const repo = await selectRepository(gitAPI);
				if (!repo) {
					vscode.window.showInformationMessage('No Git repository found.');
					return;
				}
				const repoPath = repo.rootUri.fsPath;
				const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);

				if (!diffResult || !diffResult.trim()) {
					vscode.window.showInformationMessage('No staged changes found for agentic review.');
					return;
				}

				// Apply diff filtering
				const filterConfig = await getDiffFilterConfigWithYaml(outputChannel);
				const filterResult = filterDiff(diffResult, filterConfig);
				const filteredDiff = filterResult.filteredDiff;

				if (!filteredDiff || !filteredDiff.trim()) {
					vscode.window.showInformationMessage('All changes were filtered out. No code to review.');
					return;
				}

				const filterSummary = getFilterSummary(filterResult.stats);
				if (filterSummary) {
					outputChannel.appendLine(`\n--- Diff Filter (Agent) ---`);
					outputChannel.appendLine(filterSummary);
				}

				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Agentic Review',
					cancellable: true
				}, async (progress, token) => {
					// Build profile + skill context strings
					let profileCtx = '';
					const profile = getActiveProfile(context);
					profileCtx = buildProfilePromptContext(profile);

					let skillCtx = '';
					if (_skillsServiceInstance) {
						const selectedSkills = _skillsServiceInstance.getEffectiveSkills();
						if (selectedSkills && selectedSkills.length > 0) {
							const skillContents = selectedSkills.map((skill: any, idx: number) =>
								`### Skill ${idx + 1}: ${skill.name}\n${skill.content}`
							).join('\n\n');
							skillCtx = `\n\nAdditional Review Guidelines (${selectedSkills.length} skill(s) applied):\n${skillContents}\n`;
						}
					}

					// Build the AI caller that routes through the existing provider system
					const callAI = async (prompt: string): Promise<string> => {
						const cfg = vscode.workspace.getConfiguration('ollama-code-review');
						const model = getOllamaModel(cfg);
						const endpoint = cfg.get<string>('endpoint', 'http://localhost:11434/api/generate');
						const temperature = cfg.get<number>('temperature', 0);
						return callAIProvider(prompt, cfg, model, endpoint, temperature);
					};

					const reportProgressFn = (message: string) => {
						progress.report({ message });
					};

					// Phase 2: Impact Integration
					const impactContext = gatherImpactContext(filteredDiff, outputChannel);

					const result = await runAgentReview(
						filteredDiff,
						context,
						outputChannel,
						callAI,
						reportProgressFn,
						token,
						profileCtx,
						skillCtx,
						impactContext
					);

					// Capture metrics from last AI call
					const metrics = getLastPerformanceMetrics();
					const config = vscode.workspace.getConfiguration('ollama-code-review');

					if (metrics && metrics.provider === 'ollama') {
						const activeModel = await checkActiveModels(config);
						if (activeModel) { metrics.activeModel = activeModel; }
					}
					if (metrics) {
						metrics.activeProfile = getActiveProfileName(context);
					}

					// F-016: Score
					const findingCounts = parseFindingCounts(result.review);
					const scoreResult = computeScore(findingCounts);
					if (extensionGlobalStoragePath) {
						const store = ReviewScoreStore.getInstance(extensionGlobalStoragePath);
						const repoName = repo?.rootUri
							? vscode.workspace.asRelativePath(repo.rootUri)
							: 'unknown';
						let branch = 'unknown';
						try { branch = repo?.state?.HEAD?.name ?? 'unknown'; } catch { /* ignore */ }
						const scoreEntry: ReviewScore = {
							id: Date.now().toString(),
							timestamp: new Date().toISOString(),
							repo: repoName,
							branch,
							model: metrics?.model ?? getOllamaModel(config),
							profile: getActiveProfileName(context) ?? 'general',
							label: `[Agent] ${result.stepsCompleted}/5 steps, ${result.durationMs}ms`,
							...scoreResult,
							findingCounts,
							// F-011: Analytics fields
							durationMs: result.durationMs,
							reviewType: 'agent',
							filesReviewed: extractFilesFromDiff(filteredDiff),
							categories: parseIssueCategories(result.review),
							findings: result.synthesis.structuredFindings, // Store structured findings
							diff: filteredDiff,
						};
						store.addScore(scoreEntry);
						void reviewCoverageProvider?.refresh();
						checkCodeHealthRegression(scoreEntry, store);
					}
					showScoreStatusBar(scoreResult.score);

					// F-018: Notifications
					const notifPayload: NotificationPayload = {
						reviewText: result.review,
						model: metrics?.model ?? getOllamaModel(config),
						profile: getActiveProfileName(context) ?? 'general',
						score: scoreResult.score,
						findingCounts,
					};
					sendNotifications(notifPayload, outputChannel).catch(() => {});

					progress.report({ message: 'Displaying review...' });
					OllamaReviewPanel.createOrShow(result.review, filteredDiff, context, metrics);
				});
			} catch (error) {
				handleError(error, 'Agentic review failed.');
			}
		}
	);

	// F-020: Generate Architecture Diagram (Mermaid) command
	const generateDiagramCommand = vscode.commands.registerCommand(
		'ollama-code-review.generateDiagram',
		async () => {
			// Get the current review content if available, otherwise use staged diff
			let codeContent = '';
			let label = '';

			if (OllamaReviewPanel.currentPanel) {
				codeContent = OllamaReviewPanel.currentPanel.getOriginalDiff();
				label = 'current review';
			}

			if (!codeContent) {
				// Fall back to staged diff
				const gitAPI = getGitAPI();
				if (gitAPI) {
					const repo = await selectRepository(gitAPI);
					if (repo) {
						const repoPath = repo.rootUri.fsPath;
						codeContent = await runGitCommand(repoPath, ['diff', '--staged']);
						label = 'staged changes';
					}
				}
			}

			if (!codeContent || !codeContent.trim()) {
				vscode.window.showInformationMessage('No code available for diagram generation. Open a review or stage some changes.');
				return;
			}

			try {
				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Ollama: Generating diagram…',
					cancellable: true
				}, async (progress, token) => {
					progress.report({ message: `Generating Mermaid diagram from ${label}…` });

					const callAI = async (prompt: string): Promise<string> => {
						const cfg = vscode.workspace.getConfiguration('ollama-code-review');
						const model = getOllamaModel(cfg);
						const endpoint = cfg.get<string>('endpoint', 'http://localhost:11434/api/generate');
						const temperature = cfg.get<number>('temperature', 0.3);
						return callAIProvider(prompt, cfg, model, endpoint, temperature);
					};

					const result = await generateMermaidDiagram(codeContent, callAI);

					if (token.isCancellationRequested) { return; }

					if (!result.mermaidCode) {
						vscode.window.showWarningMessage('Could not generate a valid Mermaid diagram from the provided code.');
						return;
					}

					// Show the diagram in the review panel
					const diagramMarkdown = `## Architecture Diagram\n\n${result.diagramType ? `**Type:** ${result.diagramType}\n\n` : ''}\`\`\`mermaid\n${result.mermaidCode}\n\`\`\`\n\n<div class="mermaid">\n${result.mermaidCode}\n</div>\n\n---\n\n### Raw Mermaid Source\n\n\`\`\`\n${result.mermaidCode}\n\`\`\``;

					const metrics = getLastPerformanceMetrics();
					OllamaReviewPanel.createOrShow(diagramMarkdown, codeContent, context, metrics);
				});
			} catch (error) {
				handleError(error, 'Failed to generate diagram.');
			}
		}
	);

	// F-030: Multi-Model Review Comparison — run the same review across multiple models in parallel
	const compareModelsCommand = vscode.commands.registerCommand(
		'ollama-code-review.compareModels',
		async () => {
			try {
				const gitAPI = getGitAPI();
				if (!gitAPI) { return; }
				const repo = await selectRepository(gitAPI);
				if (!repo) {
					vscode.window.showInformationMessage('No Git repository found.');
					return;
				}
				const repoPath = repo.rootUri.fsPath;
				const diffResult = await runGitCommand(repoPath, ['diff', '--staged']);

				if (!diffResult || !diffResult.trim()) {
					vscode.window.showInformationMessage('No staged changes found. Stage some changes first.');
					return;
				}

				// Apply diff filtering
				const filterConfig = await getDiffFilterConfigWithYaml(outputChannel);
				const filterResult = filterDiff(diffResult, filterConfig);
				const filteredDiff = filterResult.filteredDiff;

				if (!filteredDiff || !filteredDiff.trim()) {
					vscode.window.showInformationMessage('All changes were filtered out. No code to review.');
					return;
				}

				// Build the list of available models for the QuickPick
				const config = vscode.workspace.getConfiguration('ollama-code-review');
				const allModels = [
					...V0_MODELS,
					{ label: 'gemma4:31b-cloud', description: 'Gemma 4 cloud model' },
					{ label: 'qwen3-coder:480b-cloud', description: 'Cloud coding model' },
					{ label: 'glm-4.7:cloud', description: 'GLM cloud model' },
					{ label: 'glm-4.7-flash', description: 'GLM 4.7 Flash (Z.AI)' },
					{ label: 'gemini-2.5-flash', description: 'Gemini 2.5 Flash (Google AI)' },
					{ label: 'gemini-2.5-pro', description: 'Gemini 2.5 Pro (Google AI)' },
					{ label: 'mistral-large-latest', description: 'Mistral Large (Mistral AI)' },
					{ label: 'mistral-small-latest', description: 'Mistral Small (Mistral AI)' },
					{ label: 'codestral-latest', description: 'Codestral (Mistral AI)' },
					{ label: 'MiniMax-M2.5', description: 'MiniMax M2.5' },
					{ label: 'claude-sonnet-4-20250514', description: 'Claude Sonnet 4 (Anthropic)' },
					{ label: 'claude-opus-4-20250514', description: 'Claude Opus 4 (Anthropic)' },
					{ label: 'claude-3-7-sonnet-20250219', description: 'Claude 3.7 Sonnet (Anthropic)' },
				];

				// Also try to fetch local Ollama models
				try {
					const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
					const baseUrl = endpoint.replace(/\/api\/generate\/?$/, '').replace(/\/$/, '');
					const controller = new AbortController();
					const timeout = setTimeout(() => controller.abort(), 3000);
					const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
					clearTimeout(timeout);
					if (resp.ok) {
						const data = await resp.json() as { models: Array<{ name: string; details?: { parameter_size?: string } }> };
						for (const m of data.models) {
							allModels.push({ label: m.name, description: `Local Ollama${m.details?.parameter_size ? ' • ' + m.details.parameter_size : ''}` });
						}
					}
				} catch { /* Ollama not running — skip local models */ }

				const selected = await vscode.window.showQuickPick(
					allModels.map(m => ({ ...m, picked: false })),
					{
						placeHolder: 'Select 2-4 models to compare (use checkboxes)',
						canPickMany: true,
					},
				);

				if (!selected || selected.length < 2) {
					vscode.window.showInformationMessage('Please select at least 2 models to compare.');
					return;
				}

				if (selected.length > 4) {
					vscode.window.showInformationMessage('Please select at most 4 models.');
					return;
				}

				const modelNames = selected.map(s => s.label);
				outputChannel.appendLine(`\n[Compare Models] Starting comparison with: ${modelNames.join(', ')}`);

				await vscode.window.withProgress({
					location: vscode.ProgressLocation.Notification,
					title: 'Comparing models...',
					cancellable: true,
				}, async (progress, token) => {
					// Build the review prompt (same as getOllamaReview but without calling provider)
					const frameworksList = (await getEffectiveFrameworks(outputChannel)).join(', ');
					let skillContext = '';
					if (_skillsServiceInstance) {
						const selectedSkills = _skillsServiceInstance.getEffectiveSkills();
						if (selectedSkills && selectedSkills.length > 0) {
							const skillContents = selectedSkills.map((skill: any, idx: number) =>
								`### Skill ${idx + 1}: ${skill.name}\n${skill.content}`
							).join('\n\n');
							skillContext = `\n\nAdditional Review Guidelines (${selectedSkills.length} skill(s) applied):\n${skillContents}\n`;
						}
					}
					let profileCtx = '';
					const profile = getActiveProfile(context);
					profileCtx = buildProfilePromptContext(profile);

					const promptTemplate = await getEffectiveReviewPrompt(DEFAULT_REVIEW_PROMPT, outputChannel);
					const variables: Record<string, string> = {
						code: filteredDiff,
						frameworks: frameworksList,
						skills: skillContext,
						profile: profileCtx,
					};
					let prompt = resolvePrompt(promptTemplate, variables);
					if (skillContext && !promptTemplate.includes('${skills}')) { prompt += '\n' + skillContext; }
					if (profileCtx && !promptTemplate.includes('${profile}')) { prompt += '\n' + profileCtx; }

					// Run all models in parallel
					const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
					const temperature = config.get<number>('temperature', 0);

					const entries: ModelComparisonEntry[] = await Promise.all(
						modelNames.map(async (model) => {
							if (token.isCancellationRequested) {
								return {
									model,
									provider: providerRegistry.resolve(model).name,
									review: '',
									durationMs: 0,
									score: 0,
									findingCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
									error: 'Cancelled',
								};
							}

							progress.report({ message: `Reviewing with ${model}...` });
							const start = Date.now();
							try {
								const provider = providerRegistry.resolve(model);
								const review = await provider.generate(prompt, {
									config,
									model,
									endpoint,
									temperature,
								}, { captureMetrics: false });

								const dur = Date.now() - start;
								const counts = parseFindingCounts(review);
								const scoreResult = computeScore(counts);

								outputChannel.appendLine(`[Compare Models] ${model} completed in ${dur}ms — score ${scoreResult.score}/100`);

								return {
									model,
									provider: provider.name,
									review,
									durationMs: dur,
									score: scoreResult.score,
									findingCounts: counts,
								};
							} catch (err: any) {
								const dur = Date.now() - start;
								const errMsg = err?.message || String(err);
								outputChannel.appendLine(`[Compare Models] ${model} failed: ${errMsg}`);
								return {
									model,
									provider: providerRegistry.resolve(model).name,
									review: '',
									durationMs: dur,
									score: 0,
									findingCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
									error: errMsg,
								};
							}
						}),
					);

					const comparisonResult: ComparisonResult = {
						diff: filteredDiff,
						entries,
						timestamp: new Date().toLocaleString(),
						commonFindings: [],
					};

					const successfulEntries = entries.filter(entry => !entry.error && entry.review.trim());
					if (successfulEntries.length > 0) {
						const bestEntry = successfulEntries.reduce((best, current) =>
							current.score > best.score ? current : best
						);
						if (extensionGlobalStoragePath) {
							const bestScoreResult = computeScore(bestEntry.findingCounts);
							const store = ReviewScoreStore.getInstance(extensionGlobalStoragePath);
							const repoName = repo.rootUri
								? vscode.workspace.asRelativePath(repo.rootUri)
								: 'unknown';
							let branch = 'unknown';
							try { branch = repo.state.HEAD?.name ?? 'unknown'; } catch { /* ignore */ }
							const scoreEntry: ReviewScore = {
								id: Date.now().toString(),
								timestamp: new Date().toISOString(),
								repo: repoName,
								branch,
								model: bestEntry.model,
								profile: getActiveProfileName(context) ?? 'general',
								label: `[Compare Models] Best of ${successfulEntries.length}: ${bestEntry.model}`,
								...bestScoreResult,
								findingCounts: bestEntry.findingCounts,
								durationMs: bestEntry.durationMs,
								reviewType: 'staged',
								filesReviewed: extractFilesFromDiff(filteredDiff),
								categories: parseIssueCategories(bestEntry.review),
								findings: normalizeReviewResult(bestEntry.review, filteredDiff),
								diff: filteredDiff,
							};
							store.addScore(scoreEntry);
							void reviewCoverageProvider?.refresh();
							checkCodeHealthRegression(scoreEntry, store);
						}
						showScoreStatusBar(bestEntry.score);
					}

					ComparisonPanel.createOrShow(comparisonResult);
					outputChannel.appendLine(`[Compare Models] Comparison complete. ${entries.filter(e => !e.error).length}/${entries.length} succeeded.`);
					});
			} catch (error) {
				handleError(error, 'Failed to compare models.');
			}
		}
	);

	// F-048: Restore a past review from history
	const restoreReviewFromHistoryCommand = vscode.commands.registerCommand(
		'ollama-code-review.restoreReviewFromHistory',
		async (score: ReviewScore) => {
			if (!isRestorableReviewScore(score)) {
				vscode.window.showWarningMessage('This review entry does not have valid findings or diff data for restoration.');
				return;
			}

			if (!findingsTreeProvider) {
				vscode.window.showWarningMessage('Findings view is not available. Cannot restore review.');
				return;
			}

			try {
				await restoreReviewState(score, context, { showPanel: true });
			} catch (err) {
				outputChannel.appendLine(`[Restore] Failed to restore review: ${err}`);
				vscode.window.showErrorMessage('Failed to restore review. The stored data may be corrupted.');
			}
		}
	);

	const exportAgentHandoffCommand = vscode.commands.registerCommand(
		'ollama-code-review.exportAgentHandoff',
		async () => {
			const panel = OllamaReviewPanel.currentPanel;
			if (!panel) {
				vscode.window.showWarningMessage('Run a review before exporting an agent handoff.');
				return;
			}
			try {
				await vscode.env.clipboard.writeText(JSON.stringify(panel.getAgentHandoff(), null, 2));
				vscode.window.showInformationMessage('Agent handoff JSON copied to clipboard!');
			} catch (error) {
				handleError(error, 'Failed to export agent handoff.');
			}
		}
	);

	context.subscriptions.push(
		reviewStagedChangesCommand,
		scanSecretsCommand,
		reviewCommitRangeCommand,
		reviewChangesBetweenTwoBranchesCommand,
		copyBranchDiffForLLMCommand,
		exportAgentHandoffCommand,
		generateCommitMessageCommand,
		suggestRefactoringCommand,
		reviewCommitCommand,
		...integrationCommands,
		togglePreCommitGuardCommand,
		reviewAndCommitCommand,
		guardStatusBarItem,
		agentReviewCommand,
		generateDiagramCommand,
		indexCodebaseCommand,
		clearRagIndexCommand,
		suggestVersionBumpCommand,
		compareModelsCommand,
		restoreReviewFromHistoryCommand,
	);
}

export function deactivate() {
	// Dispose webview panels
	if (OllamaReviewPanel.currentPanel) {
		OllamaReviewPanel.currentPanel.dispose();
	}
	if (SkillsBrowserPanel.currentPanel) {
		SkillsBrowserPanel.currentPanel.dispose();
	}
	if (ExplainCodePanel.currentPanel) {
		ExplainCodePanel.currentPanel.dispose();
	}
	if (GenerateTestsPanel.currentPanel) {
		GenerateTestsPanel.currentPanel.dispose();
	}
	if (FixPreviewPanel.currentPanel) {
		FixPreviewPanel.currentPanel.dispose();
	}
	if (DocumentationPreviewPanel.currentPanel) {
		DocumentationPreviewPanel.currentPanel.dispose();
	}

	// Stop MCP server if running
	if (mcpServerInstance?.isRunning()) {
		mcpServerInstance.stop().catch(() => {});
		mcpServerInstance = undefined;
	}
	disposeSembleService();

	// Dispose skills service (clears in-memory caches)
	if (_skillsServiceInstance) {
		_skillsServiceInstance.dispose();
		setSkillsService(null);
	}

	// Dispose output channel
	if (outputChannel) {
		outputChannel.dispose();
	}
}
