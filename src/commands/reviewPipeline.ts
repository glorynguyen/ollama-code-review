import * as vscode from 'vscode';
import * as path from 'path';
import { OllamaReviewPanel } from '../reviewProvider';
import { SkillsService } from '../skillsService';
import { getOllamaModel } from '../utils';
import { filterDiff, getFilterSummary, getDiffFilterConfigWithYaml } from '../diffFilter';
import {
	getEffectiveFrameworks,
} from '../config/promptLoader';
import {
	getActiveProfileName,
	getActiveProfile,
	buildProfilePromptContext,
	setActiveProfileName,
} from '../profiles';
import {
	gatherContext,
	getContextGatheringConfig,
	ContextBundle,
	parseImports,
	resolveImport,
	readFileContent,
} from '../context';
import { sendNotifications, type FindingCounts, type NotificationPayload } from '../notifications';
import type { ReviewFinding } from '../github/commentMapper';
import {
	parseFindingCounts,
	computeScore,
	ReviewScoreStore,
	type ReviewScore,
} from '../reviewScore';
import { parseIssueCategories, extractFilesFromDiff } from '../analytics';
import {
	loadKnowledgeBase,
	getKnowledgeBaseConfig,
	formatKnowledgeForPrompt,
} from '../knowledge';
import {
	JsonVectorStore,
	getRagConfig,
	getRagContext,
	buildRagContextSection,
	isEmbeddingModelAvailable,
} from '../rag';
import { loadRulesDirectory } from '../rules/loader';
import {
	loadContentstackSchemas,
	getContentstackConfig,
	parseContentstackAccesses,
	validateFieldAccesses,
	buildContentstackPromptSection,
} from '../contentstack';
import { ReviewDecorationsManager, getAnnotationsConfig } from '../reviewDecorations';
import { ReviewCoverageProvider } from '../reviewCoverage';
import {
	type PerformanceMetrics,
	checkActiveModels,
	getLastPerformanceMetrics,
	clearPerformanceMetrics,
	setLastPerformanceMetrics,
} from './providerClients';
import { type ProviderRequestContext, providerRegistry } from '../providers';
import {
	updateProfileStatusBar,
} from './uiHelpers';
import { buildReviewPrompt as buildSharedReviewPrompt } from '../reviewPromptBuilder';
import {
	FindingLifecycleStore,
	FindingsTreeProvider,
	STRUCTURED_REVIEW_SCHEMA_VERSION,
	filterReviewNoise,
	fingerprintFinding,
	lifecycleSummary,
	normalizeReviewResult,
	renderValidatedReviewMarkdown,
	toLegacyReviewFinding,
	type FindingLifecycleResult,
	type ValidatedStructuredReviewResult,
} from '../reviewFindings';
import { scanDiffForSecrets, toStructuredFindings, type SecretFinding } from '../secretScanner';
import { renderTodoMarkdown, scanDiffForTodoMarkers, toStructuredTodoFindings, type TodoFinding } from '../todoScanner';
import {
	buildDependencyRiskPromptContext,
	renderDependencyRiskMarkdown,
	reviewDependencyRisks,
	type DependencyRiskConfig,
} from '../dependencyReview';
import { getModelRecommendation, extractLanguagesFromDiff } from '../modelAdvisor';
import type { ModelAdvisorInput } from '../modelAdvisor';
import { MonorepoResolver } from '../autoReview/monorepo';
import {
	createPromptHash,
	createReviewCacheKey,
	getReviewCacheSettings,
	ReviewCacheStore,
} from '../reviewCache';
import { generateSmartSuggestions, type SuggestionInput } from '../smartSuggestions';
import { planReview, type ReviewPlan } from '../planner';




export const IMPORT_PER_FILE_LIMIT = 8_000;
export const IMPORT_TOTAL_BUDGET = 64_000;
export const IMPORT_MAX_DEPTH = 3;

export interface ReviewGenerationResult {
	reviewText: string;
	rawResponse: string;
	reviewPrompt: string;
	structuredReview: ValidatedStructuredReviewResult;
	cached?: boolean;
	cacheCreatedAt?: string;
	cacheHitCount?: number;
}

interface RunReviewOptions {
	copyPromptOnly?: boolean;
	promptMode?: import('../reviewPromptBuilder').ReviewPromptMode;
}

export interface ReviewPipelineContext {
	outputChannel: vscode.OutputChannel;
	getGlobalStoragePath(): string | undefined;
	getFindingsTreeProvider(): FindingsTreeProvider | undefined;
	getFindingLifecycleStore(): FindingLifecycleStore | undefined;
	getReviewCoverageProvider(): ReviewCoverageProvider | undefined;
	getProfileStatusBarItem(): vscode.StatusBarItem | undefined;
	getRagVectorStore(): JsonVectorStore | undefined;
	getRagUseOllamaEmbeddings(): boolean | undefined;
	setRagUseOllamaEmbeddings(value: boolean | undefined): void;
	getSkillsService(): SkillsService | null;
	gatherImpactContext(diff: string, outputChannel: vscode.OutputChannel): string;
	checkCodeHealthRegression(scoreEntry: ReviewScore, store: ReviewScoreStore): void;
	showScoreStatusBar(score: number): void;
}

export function createReviewPipeline(pipelineContext: ReviewPipelineContext) {
	const outputChannel = pipelineContext.outputChannel;
	const gatherImpactContext = pipelineContext.gatherImpactContext;
	const checkCodeHealthRegression = pipelineContext.checkCodeHealthRegression;
	const showScoreStatusBar = pipelineContext.showScoreStatusBar;
	function getGitAPI() {
		const gitExtension = vscode.extensions.getExtension('vscode.git')?.exports;
		if (!gitExtension) {
			vscode.window.showErrorMessage('Git extension not found. Please ensure it is enabled.');
			return undefined;
		}
		return gitExtension.getAPI(1);
	}

	function renderSecretScannerMarkdown(secrets: SecretFinding[], title = '## 🔴 Secret Scanner Findings'): string {
		return `${title}\n\n` + secrets.map((secret) => {
			const suggestion = secret.suggestion ? `\n  - Suggestion: ${secret.suggestion}` : '';
			return `- **Critical**: ${secret.message}\n  - Location: \`${secret.file}:${secret.line}\`${suggestion}`;
		}).join('\n\n') + '\n\n---\n\n';
	}

	function mergeSecretFindingsIntoReview(
		structuredReview: ValidatedStructuredReviewResult | undefined,
		reviewText: string,
		secretFindings: SecretFinding[],
	): { combinedReviewText: string; structuredReview: ValidatedStructuredReviewResult | undefined } {
		if (secretFindings.length === 0) {
			return { combinedReviewText: reviewText, structuredReview };
		}

		const baseReview = structuredReview ?? {
				schemaVersion: STRUCTURED_REVIEW_SCHEMA_VERSION,
				summary: 'Secret Scanner Results',
				findings: [],
			} satisfies ValidatedStructuredReviewResult;

		const secretsStructured = toStructuredFindings(secretFindings);
		const mergedReview: ValidatedStructuredReviewResult = {
			...baseReview,
			findings: [...secretsStructured, ...baseReview.findings],
		};

		const secretsMarkdown = renderSecretScannerMarkdown(secretFindings);
		return { combinedReviewText: secretsMarkdown + reviewText, structuredReview: mergedReview };
	}

	/** F-052: Add deterministic OSV results to the model review without asking the model to rediscover them. */
	function mergeDependencyRiskFindingsIntoReview(
		structuredReview: ValidatedStructuredReviewResult | undefined,
		reviewText: string,
		dependencyFindings: ValidatedStructuredReviewResult['findings'],
	): { combinedReviewText: string; structuredReview: ValidatedStructuredReviewResult | undefined } {
		if (dependencyFindings.length === 0) {
			return { combinedReviewText: reviewText, structuredReview };
		}

		const baseReview = structuredReview ?? {
			schemaVersion: STRUCTURED_REVIEW_SCHEMA_VERSION,
			summary: 'Dependency Risk Results',
			findings: [],
		} satisfies ValidatedStructuredReviewResult;
		const mergedReview: ValidatedStructuredReviewResult = {
			...baseReview,
			findings: [...dependencyFindings, ...baseReview.findings],
		};
		return {
			combinedReviewText: renderDependencyRiskMarkdown(dependencyFindings) + reviewText,
			structuredReview: mergedReview,
		};
	}

	function countLegacyFindings(findings: readonly ReviewFinding[]): FindingCounts {
		const counts: FindingCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
		for (const finding of findings) {
			counts[finding.severity]++;
		}
		return counts;
	}

	/**
	 * Reconcile the merged review against the workspace finding lifecycle.
	 * Suppressed findings are removed from the rendered review, the score, and the
	 * Findings Explorer so accepted risks and false positives stop creating noise.
	 */
	function applyFindingLifecycleToReview(
		structuredReview: ValidatedStructuredReviewResult | undefined,
		reviewText: string,
	): {
		reviewText: string;
		structuredReview: ValidatedStructuredReviewResult | undefined;
		findings: readonly ReviewFinding[];
		lifecycle?: FindingLifecycleResult;
	} {
		const findingLifecycleStore = pipelineContext.getFindingLifecycleStore();
		const lifecycleEnabled = vscode.workspace
			.getConfiguration('ollama-code-review')
			.get<{ enabled?: boolean }>('findingLifecycle', {})
			.enabled !== false;
		if (!structuredReview || !findingLifecycleStore || !lifecycleEnabled) {
			const findings = structuredReview?.findings.map(toLegacyReviewFinding) ?? [];
			return { reviewText, structuredReview, findings };
		}

		const legacyFindings = structuredReview.findings.map(toLegacyReviewFinding);
		const lifecycle = findingLifecycleStore.reconcile(legacyFindings);
		const visibleStructured = structuredReview.findings.filter(finding => {
			const legacy = toLegacyReviewFinding(finding);
			return !lifecycle.infos.get(fingerprintFinding(legacy))?.suppressed;
		});
		const filteredStructured: ValidatedStructuredReviewResult = {
			...structuredReview,
			findings: visibleStructured,
		};
		outputChannel.appendLine(`[Lifecycle] ${lifecycleSummary(lifecycle)}.`);
		return {
			reviewText: renderValidatedReviewMarkdown(filteredStructured),
			structuredReview: filteredStructured,
			findings: lifecycle.visibleFindings,
			lifecycle,
		};
	}
	function mergeTodoFindingsIntoReview(
		structuredReview: ValidatedStructuredReviewResult | undefined,
		reviewText: string,
		todoFindings: readonly TodoFinding[],
	): { combinedReviewText: string; structuredReview: ValidatedStructuredReviewResult | undefined } {
		if (todoFindings.length === 0) {
			return { combinedReviewText: reviewText, structuredReview };
		}
		const baseReview = structuredReview ?? {
			schemaVersion: STRUCTURED_REVIEW_SCHEMA_VERSION,
			summary: 'TODO / FIXME Results',
			findings: [],
		} satisfies ValidatedStructuredReviewResult;
		const mergedReview: ValidatedStructuredReviewResult = {
			...baseReview,
			findings: [...toStructuredTodoFindings(todoFindings), ...baseReview.findings],
		};
		return {
			combinedReviewText: renderTodoMarkdown(todoFindings) + reviewText,
			structuredReview: mergedReview,
		};
	}

	function applyReviewNoiseFilter(
		structuredReview: ValidatedStructuredReviewResult,
		config: vscode.WorkspaceConfiguration,
	): { structuredReview: ValidatedStructuredReviewResult; suppressedCount: number } {
		const suppressBuildVerifiableFindings = config.get<boolean>(
			'reviewNoiseFilter.suppressBuildVerifiableFindings',
			true,
		);
		const minConfidenceToKeep = config.get<number>(
			'reviewNoiseFilter.minConfidenceToKeep',
			0.9,
		);
		const filtered = filterReviewNoise(structuredReview, {
			suppressBuildVerifiableFindings,
			minConfidenceToKeep,
		});
		return {
			structuredReview: filtered.result,
			suppressedCount: filtered.suppressedCount,
		};
	}

	function buildReviewPlanForDiff(
		diff: string,
		context: vscode.ExtensionContext,
		config: vscode.WorkspaceConfiguration,
	): ReviewPlan {
		const extensionGlobalStoragePath = pipelineContext.getGlobalStoragePath();
		const files = extractFilesFromDiff(diff);
		const languages = extractLanguagesFromDiff(diff);
		let historicalHotspots: string[] = [];
		if (extensionGlobalStoragePath) {
			try {
				const scores = ReviewScoreStore.getInstance(extensionGlobalStoragePath).getScores(20);
				const counts = new Map<string, number>();
				for (const score of scores) {
					if (score.score >= 80) { continue; }
					for (const file of score.filesReviewed ?? []) {
						counts.set(file, (counts.get(file) ?? 0) + 1);
					}
				}
				historicalHotspots = [...counts.entries()]
					.sort((a, b) => b[1] - a[1])
					.slice(0, 10)
					.map(([file]) => file);
			} catch { /* non-fatal */ }
		}
		const model = getOllamaModel(config);
		let contextWindow: number | undefined;
		try { contextWindow = providerRegistry.getContextWindowTokens(model); } catch { /* optional */ }
		return planReview({
			diff,
			files,
			languages,
			activeProfile: getActiveProfileName(context) ?? 'general',
			model,
			contextWindow,
			historicalHotspots,
		});
	}

	async function runReview(
		diff: string,
		context: vscode.ExtensionContext,
		reviewType: import('../reviewScore').ReviewType = 'staged',
		options: RunReviewOptions = {},
	) {
		const extensionGlobalStoragePath = pipelineContext.getGlobalStoragePath();
		const findingsTreeProvider = pipelineContext.getFindingsTreeProvider();
		const reviewCoverageProvider = pipelineContext.getReviewCoverageProvider();
		const profileStatusBarItemRef = pipelineContext.getProfileStatusBarItem();
		if (!diff || !diff.trim()) {
			vscode.window.showInformationMessage('No code changes found to review in the selected range.');
			return;
		}

		const reviewStartTime = Date.now();

		// Apply diff filtering (config hierarchy: defaults → settings → .ollama-review.yaml)
		const filterConfig = await getDiffFilterConfigWithYaml(outputChannel);
		const filterResult = filterDiff(diff, filterConfig);
		const filteredDiff = filterResult.filteredDiff;

		if (!filteredDiff || !filteredDiff.trim()) {
			vscode.window.showInformationMessage('All changes were filtered out (lock files, build outputs, etc.). No code to review.');
			return;
		}

		// Show filter summary if files were filtered
		const filterSummary = getFilterSummary(filterResult.stats);
		if (filterSummary) {
			outputChannel.appendLine(`\n--- Diff Filter ---`);
			outputChannel.appendLine(filterSummary);
			outputChannel.appendLine(`Reviewing ${filterResult.stats.includedFiles} of ${filterResult.stats.totalFiles} files`);
		}

		// F-057: Adaptive Review Planner
		const plannerConfig = vscode.workspace
			.getConfiguration('ollama-code-review')
			.get<{ enabled?: boolean; autoApplyProfile?: boolean }>('reviewPlanner', {});
		let reviewPlan: ReviewPlan | undefined;
		if (plannerConfig.enabled) {
			reviewPlan = buildReviewPlanForDiff(filteredDiff, context, vscode.workspace.getConfiguration('ollama-code-review'));
			outputChannel.appendLine(`[Planner] ${reviewPlan.summary}`);
			for (const reason of reviewPlan.reasons) { outputChannel.appendLine(`[Planner] - ${reason}`); }
			const currentProfile = getActiveProfileName(context) ?? 'general';
			if (plannerConfig.autoApplyProfile !== false && reviewPlan.recommendedProfile !== currentProfile) {
				await setActiveProfileName(context, reviewPlan.recommendedProfile);
				if (profileStatusBarItemRef) { updateProfileStatusBar(profileStatusBarItemRef, context); }
				vscode.window.setStatusBarMessage(`$(ruby) Review plan: ${reviewPlan.summary}`, 6000);
			}
		}

		// F-042: Run Secret Scanner on the filtered diff
		const scannerCfg = vscode.workspace.getConfiguration('ollama-code-review').get<{ enabled?: boolean; excludePatterns?: string[] }>('secretScanner', {});
		const scannerEnabled = scannerCfg.enabled ?? true;
		const scannerExcludePatterns = scannerCfg.excludePatterns ?? [];
		let secretFindings: SecretFinding[] = [];
		if (scannerEnabled) {
			const diffForSecretScan = scannerExcludePatterns.length > 0
				? filterDiff(filteredDiff, { ignorePaths: scannerExcludePatterns, ignorePatterns: [], maxFileLines: 0, ignoreFormattingOnly: false }).filteredDiff
				: filteredDiff;
			secretFindings = scanDiffForSecrets(diffForSecretScan);
			if (secretFindings.length > 0) {
				outputChannel.appendLine(`[Secret Scanner] Found ${secretFindings.length} hardcoded secret(s) in the staged diff.`);

				// Block: never send a diff containing secrets to the LLM.
				const secretsMarkdown = renderSecretScannerMarkdown(secretFindings);
				const action = await vscode.window.showWarningMessage(
					`Secret Scanner: ${secretFindings.length} hardcoded secret(s) detected. The diff will NOT be sent to the AI model. Remove the secrets and try again.`,
					{ modal: true },
					'View Findings',
					'Dismiss',
				);

				if (action === 'View Findings') {
					const secretsStructured = toStructuredFindings(secretFindings);
					const mockStructuredReview: ValidatedStructuredReviewResult = {
						schemaVersion: STRUCTURED_REVIEW_SCHEMA_VERSION,
						summary: 'Secret Scanner Results',
						findings: secretsStructured,
					};
					const metrics = getLastPerformanceMetrics();
					OllamaReviewPanel.createOrShow(secretsMarkdown, filteredDiff, context, metrics, mockStructuredReview, 'Secret Scan');
					if (findingsTreeProvider) {
						findingsTreeProvider.setFindings(secretsMarkdown, filteredDiff);
						void vscode.commands.executeCommand('setContext', 'ollama-code-review.hasFindings', true);
					}
				}

				return; // Do NOT proceed to LLM call
			}
		}

		// F-036: Scan added lines for unresolved TODO / FIXME markers.
		const todoConfig = vscode.workspace
			.getConfiguration('ollama-code-review')
			.get<{ enabled?: boolean; markers?: string[] }>('todoFinder', {});
		const todoFindings = (todoConfig.enabled ?? true)
			? scanDiffForTodoMarkers(filteredDiff, todoConfig.markers)
			: [];
		if (todoFindings.length > 0) {
			outputChannel.appendLine(`[TODO Finder] Found ${todoFindings.length} unresolved marker(s) in added lines.`);
		}

		// F-052: inspect dependency manifests from the original diff. Lock files are
		// normally filtered from AI context, but dependency risk detection still needs
		// the complete manifest diff to retain exact line anchors.
		const dependencyReviewConfig = vscode.workspace.getConfiguration('ollama-code-review')
			.get<DependencyRiskConfig>('dependencyReview', {});
		let lockfileText: string | undefined;
		let lockfilePath: string | undefined;
		const dependencyWorkspace = vscode.workspace.workspaceFolders?.[0];
		if (dependencyWorkspace && (!reviewPlan || reviewPlan.dependencyScan)) {
			try {
				const lockUri = vscode.Uri.joinPath(dependencyWorkspace.uri, 'package-lock.json');
				lockfileText = Buffer.from(await vscode.workspace.fs.readFile(lockUri)).toString('utf8');
				lockfilePath = 'package-lock.json';
			} catch { /* no package-lock.json */ }
		}
		const dependencyRisk = reviewPlan && !reviewPlan.dependencyScan
			? { changes: [], findings: [], checkedCount: 0, failures: 0 }
			: await reviewDependencyRisks(diff, dependencyReviewConfig, undefined, { lockfileText, lockfilePath });
		if (dependencyRisk.changes.length > 0) {
			outputChannel.appendLine(
				`[Dependency Review] Checked ${dependencyRisk.checkedCount} of ${dependencyRisk.changes.length} changed direct dependenc${dependencyRisk.changes.length === 1 ? 'y' : 'ies'}; found ${dependencyRisk.findings.length} advisories.`
			);
		}
		if (dependencyRisk.failures > 0) {
			outputChannel.appendLine(`[Dependency Review] OSV lookup failed for ${dependencyRisk.failures} dependenc${dependencyRisk.failures === 1 ? 'y' : 'ies'}; continuing without those results.`);
		}
		const dependencyRiskContext = buildDependencyRiskPromptContext(dependencyRisk.findings);

		// F-022: Determine whether streaming is enabled and supported for the active model
		const streamingConfig = vscode.workspace.getConfiguration('ollama-code-review');
		const streamingEnabled = streamingConfig.get<boolean>('streaming.enabled', true);
		let activeModel = getOllamaModel(streamingConfig);

		// F-037: Auto-select best model if enabled
		if (streamingConfig.get<boolean>('autoSelectModel', false)) {
			try {
				const languages = extractLanguagesFromDiff(filteredDiff);
				const reviewTypeToTask: Record<string, import('../modelAdvisor').TaskType> = {
					staged: 'review', commit: 'review', 'commit-range': 'review', 'branch-compare': 'review',
					pr: 'review', file: 'file-review', folder: 'file-review', selection: 'file-review', agent: 'agent-review',
				};
				const advisorInput: ModelAdvisorInput = {
					taskType: reviewTypeToTask[reviewType] ?? 'review',
					languages,
					contentLength: filteredDiff.length,
					activeProfile: getActiveProfileName(context) ?? undefined,
				};
				const advice = await getModelRecommendation(advisorInput, streamingConfig);
				if (advice.recommended.modelId !== activeModel) {
					outputChannel.appendLine(`[Model Advisor] Auto-selected: ${advice.recommended.modelId} (${advice.recommended.reason}, score ${Math.round(advice.recommended.score * 100)}%)`);
					await streamingConfig.update('model', advice.recommended.modelId, vscode.ConfigurationTarget.Global);
					activeModel = advice.recommended.modelId;
					vscode.window.setStatusBarMessage(`⭐ Auto-selected model: ${activeModel}`, 5000);
				}
			} catch (err) {
				outputChannel.appendLine(`[Model Advisor] Auto-select failed, using current model: ${err}`);
			}
		}
		const structuredReviewMode = true;
		const supportsStreaming = !structuredReviewMode && streamingEnabled && providerRegistry.resolve(activeModel).supportsStreaming();

		// Gather context (always, regardless of streaming)
		let contextBundle: ContextBundle | undefined;
		const ctxConfig = getContextGatheringConfig();
		if (ctxConfig.enabled) {
			try {
				contextBundle = await gatherContext(filteredDiff, ctxConfig, outputChannel, providerRegistry.getContextWindowTokens(activeModel));
			} catch (err) {
				outputChannel.appendLine(`[Context Gathering] Error: ${err}`);
			}
		}

		// Phase 2: Impact Integration — identify downstream consumers of changed files
		let impactContext = gatherImpactContext(filteredDiff, outputChannel);
		if (reviewPlan?.promptContext) {
			impactContext = [impactContext, reviewPlan.promptContext].filter(Boolean).join('\n\n');
		}

		// MCP Mode: Copy prompt only (F-029)
		const mcpEnabled = options.copyPromptOnly ?? vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('mcp.enabled', false);

		if (mcpEnabled) {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: "Ollama Code Review",
				cancellable: false
			}, async (progress) => {
				progress.report({ message: 'Building review prompt for MCP...' });
				const prompt = await buildReviewPrompt({
					context,
					contextBundle,
					diff: filteredDiff,
					outputChannel,
					promptMode: options.promptMode,
					impactContext,
					dependencyRiskContext,
				});
				await vscode.env.clipboard.writeText(prompt);
				vscode.window.setStatusBarMessage('$(clippy) Review prompt copied to clipboard for MCP use', 5000);
				outputChannel.appendLine(`[Review] MCP mode enabled for ${reviewType}. Prompt copied to clipboard instead of sending to an LLM.`);
			});

			vscode.window.showInformationMessage(
				`MCP is enabled, so the ${reviewType.replace('-', ' ')} review prompt was copied to your clipboard instead of being sent to an LLM.`
			);
			return;
		}

		if (supportsStreaming) {
			// F-022: Streaming path — open panel first, stream chunks in real-time
			const reviewPanel = OllamaReviewPanel.startStreaming(filteredDiff, context);

			try {
				let injectedSecrets = false;
				const reviewResult = await getOllamaReview(filteredDiff, context, contextBundle, (chunk) => {
					if (!injectedSecrets && secretFindings.length > 0) {
						reviewPanel.pushChunk(renderSecretScannerMarkdown(secretFindings));
						injectedSecrets = true;
					}
					reviewPanel.pushChunk(chunk);
				}, impactContext, dependencyRiskContext);

				const secretMerged = mergeSecretFindingsIntoReview(reviewResult.structuredReview, reviewResult.reviewText, secretFindings);
				const todoMerged = mergeTodoFindingsIntoReview(
					secretMerged.structuredReview,
					secretMerged.combinedReviewText,
					todoFindings,
				);
				const merged = mergeDependencyRiskFindingsIntoReview(
					todoMerged.structuredReview,
					todoMerged.combinedReviewText,
					dependencyRisk.findings,
				);
				const lifecycleApplied = applyFindingLifecycleToReview(
					merged.structuredReview ?? reviewResult.structuredReview,
					merged.combinedReviewText,
				);
				const review = lifecycleApplied.reviewText;
				const structuredReview = lifecycleApplied.structuredReview;

				const metrics = getLastPerformanceMetrics();
				const cfg = vscode.workspace.getConfiguration('ollama-code-review');
				if (metrics && metrics.provider === 'ollama') {
					const activeModelInfo = await checkActiveModels(cfg);
					if (activeModelInfo) { metrics.activeModel = activeModelInfo; }
				}
				if (metrics) { metrics.activeProfile = getActiveProfileName(context); }

				reviewPanel.finalizeStream(metrics);

				// F-016: Score
				const findingCounts = lifecycleApplied.lifecycle
					? countLegacyFindings(lifecycleApplied.findings)
					: parseFindingCounts(review);
				const scoreResult = computeScore(findingCounts);
				if (extensionGlobalStoragePath) {
					const store = ReviewScoreStore.getInstance(extensionGlobalStoragePath);
					const gitAPI = getGitAPI();
					const repo = gitAPI?.repositories?.[0];
					const repoName = repo?.rootUri ? vscode.workspace.asRelativePath(repo.rootUri) : 'unknown';
					let branch = 'unknown';
					try { branch = repo?.state?.HEAD?.name ?? 'unknown'; } catch { /* ignore */ }
					const scoreEntry: ReviewScore = {
						id: Date.now().toString(),
						timestamp: new Date().toISOString(),
						repo: repoName,
						branch,
						model: metrics?.model ?? getOllamaModel(cfg),
						profile: getActiveProfileName(context) ?? 'general',
						...scoreResult,
						findingCounts,
						durationMs: Date.now() - reviewStartTime,
						reviewType,
						filesReviewed: extractFilesFromDiff(filteredDiff),
						categories: parseIssueCategories(review),
						findings: structuredReview,
						diff: filteredDiff,
					};
					store.addScore(scoreEntry);
					void reviewCoverageProvider?.refresh();
					checkCodeHealthRegression(scoreEntry, store);
					outputChannel.appendLine(`[Score] Quality score: ${scoreResult.score}/100 (${findingCounts.critical}C ${findingCounts.high}H ${findingCounts.medium}M ${findingCounts.low}L)`);
				}
				showScoreStatusBar(scoreResult.score);

				// F-029: Apply inline annotations to editors
				try {
					const annotCfg = getAnnotationsConfig();
					if (annotCfg.enabled) {
						ReviewDecorationsManager.getInstance().applyFromReview(review, filteredDiff);
					}
				} catch (err) {
					outputChannel.appendLine(`[Annotations] Error: ${err}`);
				}

				// F-031: Update Findings Explorer tree view
				try {
					if (findingsTreeProvider && (lifecycleApplied.lifecycle || structuredReview?.findings || secretFindings.length > 0 || dependencyRisk.findings.length > 0)) {
						findingsTreeProvider.setFindingsFromLegacy(lifecycleApplied.findings, Date.now(), lifecycleApplied.lifecycle);
						void vscode.commands.executeCommand('setContext', 'ollama-code-review.hasFindings', findingsTreeProvider.count > 0)
							.then(undefined, (err: unknown) => {
								outputChannel.appendLine(`[FindingsExplorer] Failed to set context: ${String(err)}`);
							});
					}
				} catch (err) {
					outputChannel.appendLine(`[FindingsExplorer] Error: ${err}`);
				}

				// F-018: Notifications
				{
					const notifPayload: NotificationPayload = {
						reviewText: review,
						model: metrics?.model ?? getOllamaModel(cfg),
						profile: getActiveProfileName(context) ?? 'general',
						score: scoreResult.score,
						findingCounts,
					};
					try {
						const gitAPI = getGitAPI();
						const repo = gitAPI?.repositories?.[0];
						notifPayload.branch = repo?.state?.HEAD?.name ?? undefined;
						notifPayload.repoName = repo?.rootUri ? vscode.workspace.asRelativePath(repo.rootUri) : undefined;
					} catch { /* ignore */ }
					sendNotifications(notifPayload, outputChannel).catch(() => { /* already logged */ });
				}
			} catch (error) {
				reviewPanel.finalizeStream(null);
				throw error;
			}
			return;
		}

		await vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: "Ollama Code Review",
			cancellable: false
		}, async (progress) => {
			progress.report({ message: `Asking AI for a structured review (${filterResult.stats.includedFiles} files)...` });
			const reviewResult = await getOllamaReview(filteredDiff, context, contextBundle, undefined, impactContext, dependencyRiskContext);
			const secretMerged = mergeSecretFindingsIntoReview(reviewResult.structuredReview, reviewResult.reviewText, secretFindings);
			const todoMerged = mergeTodoFindingsIntoReview(
				secretMerged.structuredReview,
				secretMerged.combinedReviewText,
				todoFindings,
			);
			const merged = mergeDependencyRiskFindingsIntoReview(
				todoMerged.structuredReview,
				todoMerged.combinedReviewText,
				dependencyRisk.findings,
			);
			const lifecycleApplied = applyFindingLifecycleToReview(
				merged.structuredReview ?? reviewResult.structuredReview,
				merged.combinedReviewText,
			);
			const review = lifecycleApplied.reviewText;
			const structuredReview = lifecycleApplied.structuredReview;

			// Get performance metrics and check for active model
			const metrics = getLastPerformanceMetrics();
			const config = vscode.workspace.getConfiguration('ollama-code-review');

			// Check active models for Ollama provider
			if (metrics && metrics.provider === 'ollama') {
				const activeModel = await checkActiveModels(config);
				if (activeModel) {
					metrics.activeModel = activeModel;
				}
			}

			// Attach active profile to metrics for display
			if (metrics) {
				metrics.activeProfile = getActiveProfileName(context);
			}

			// F-016: Compute quality score and persist to history
			const findingCounts = lifecycleApplied.lifecycle
				? countLegacyFindings(lifecycleApplied.findings)
				: parseFindingCounts(review);
			const scoreResult = computeScore(findingCounts);
			if (extensionGlobalStoragePath) {
				const store = ReviewScoreStore.getInstance(extensionGlobalStoragePath);
				const gitAPI = getGitAPI();
				const repo = gitAPI?.repositories?.[0];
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
					model: metrics?.model ?? getOllamaModel(vscode.workspace.getConfiguration('ollama-code-review')),
					profile: getActiveProfileName(context) ?? 'general',
					...scoreResult,
					findingCounts,
					// F-011: Analytics fields
					durationMs: Date.now() - reviewStartTime,
					reviewType,
					filesReviewed: extractFilesFromDiff(filteredDiff),
					categories: parseIssueCategories(review),
					findings: structuredReview,
					diff: filteredDiff,
				};
				store.addScore(scoreEntry);
				void reviewCoverageProvider?.refresh();
				checkCodeHealthRegression(scoreEntry, store);
				outputChannel.appendLine(`[Score] Quality score: ${scoreResult.score}/100 (${findingCounts.critical}C ${findingCounts.high}H ${findingCounts.medium}M ${findingCounts.low}L)`);
			}

			// F-016: Update score status bar
			showScoreStatusBar(scoreResult.score);

			// F-029: Apply inline annotations to editors
			try {
				const annotCfg = getAnnotationsConfig();
				if (annotCfg.enabled) {
					ReviewDecorationsManager.getInstance().applyFromReview(review, filteredDiff);
				}
			} catch (err) {
				outputChannel.appendLine(`[Annotations] Error: ${err}`);
			}

			// F-031: Update Findings Explorer tree view
			try {
				if (findingsTreeProvider && (lifecycleApplied.lifecycle || structuredReview?.findings || secretFindings.length > 0 || dependencyRisk.findings.length > 0)) {
					findingsTreeProvider.setFindingsFromLegacy(lifecycleApplied.findings, Date.now(), lifecycleApplied.lifecycle);
					void vscode.commands.executeCommand('setContext', 'ollama-code-review.hasFindings', findingsTreeProvider.count > 0)
						.then(undefined, (err: unknown) => {
							outputChannel.appendLine(`[FindingsExplorer] Failed to set context: ${String(err)}`);
						});
				}
			} catch (err) {
				outputChannel.appendLine(`[FindingsExplorer] Error: ${err}`);
			}

			// F-018: Send notifications (non-blocking, failures are logged)
			{
				const cfg = vscode.workspace.getConfiguration('ollama-code-review');
				const notifPayload: NotificationPayload = {
					reviewText: review,
					model: metrics?.model ?? getOllamaModel(cfg),
					profile: getActiveProfileName(context) ?? 'general',
					score: scoreResult.score,
					findingCounts,
				};
				// Attempt to get branch for notification label
				try {
					const gitAPI = getGitAPI();
					const repo = gitAPI?.repositories?.[0];
					notifPayload.branch = repo?.state?.HEAD?.name ?? undefined;
					notifPayload.repoName = repo?.rootUri
						? vscode.workspace.asRelativePath(repo.rootUri)
						: undefined;
				} catch { /* ignore */ }
				sendNotifications(notifPayload, outputChannel).catch(() => { /* already logged inside */ });
			}

			progress.report({ message: "Displaying review..." });

			// F-049: Smart Review Suggestions — generate contextual next-step recommendations
			try {
				const filesReviewed = extractFilesFromDiff(filteredDiff);
				const fixableCount = findingsTreeProvider
					? findingsTreeProvider.getFindings().filter(f => f.file && f.line !== undefined).length
					: 0;
				const recentScores = extensionGlobalStoragePath
					? ReviewScoreStore.getInstance(extensionGlobalStoragePath).getScores(10)
					: [];
				const suggestionInput: SuggestionInput = {
					findingCounts,
					activeProfile: getActiveProfileName(context) ?? 'general',
					filesReviewed,
					diff: filteredDiff,
					score: scoreResult.score,
					categories: parseIssueCategories(review),
					recentScores,
					fixableCount,
					totalFindings: findingsTreeProvider?.count ?? 0,
				};
				const { suggestions } = generateSmartSuggestions(suggestionInput);
				if (suggestions.length > 0) {
					const top = suggestions[0];
					const actions = suggestions.slice(0, 3).map(s => s.title);
					vscode.window.showInformationMessage(
						`💡 ${top.title}`,
						...actions
					).then(selected => {
						if (!selected) { return; }
						const match = suggestions.find(s => s.title === selected);
						if (match?.command) {
							void vscode.commands.executeCommand(match.command, ...(match.commandArgs ?? []));
						}
					}, () => { /* ignore dismiss */ });
				}
			} catch (err) {
				outputChannel.appendLine(`[SmartSuggestions] Error: ${err}`);
			}

			OllamaReviewPanel.createOrShow(review, filteredDiff, context, metrics, structuredReview, reviewResult.reviewPrompt);
		});
	}

	/**
	 * F-019: Run a review on arbitrary file/folder/selection content (no Git diff required).
	 *
	 * Bypasses diff filtering and uses a simpler file-review prompt so the model
	 * knows there is no diff context. Integrates with F-016 scoring and F-018 notifications.
	 */
	async function runFileReview(
		content: string,
		label: string,
		context: vscode.ExtensionContext,
		reviewType: import('../reviewScore').ReviewType = 'file',
		filesReviewed: string[] = [],
	) {
		const extensionGlobalStoragePath = pipelineContext.getGlobalStoragePath();
		const reviewCoverageProvider = pipelineContext.getReviewCoverageProvider();
		if (!content || !content.trim()) {
			vscode.window.showInformationMessage('No content to review.');
			return;
		}

		const reviewStartTime = Date.now();
		const mcpEnabled = vscode.workspace.getConfiguration('ollama-code-review').get<boolean>('mcp.enabled', false);

		if (mcpEnabled) {
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: "Ollama Code Review",
				cancellable: false,
			}, async (progress) => {
				progress.report({ message: `Building review prompt for ${label}...` });
				// Get the raw prompt instead of calling AI
				const prompt = await getOllamaFileReview(content, label, context, true);
				await vscode.env.clipboard.writeText(prompt);
				vscode.window.setStatusBarMessage('$(clippy) Review prompt copied to clipboard for MCP use', 5000);
				outputChannel.appendLine(`[File Review] MCP mode enabled for ${label}. Prompt copied to clipboard.`);
			});

			vscode.window.showInformationMessage(
				`MCP is enabled, so the review prompt for '${label}' was copied to your clipboard instead of being sent to an LLM.`
			);
			return;
		}

		await vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: "Ollama Code Review",
			cancellable: false,
		}, async (progress) => {
			progress.report({ message: `${label} — asking AI for review…` });

			// Use a file-review flavoured prompt that does not mention git diff format
			const review = await getOllamaFileReview(content, label, context);

			// F-016: Score
			const findingCounts = parseFindingCounts(review);
			const scoreResult = computeScore(findingCounts);
			if (extensionGlobalStoragePath) {
				const store = ReviewScoreStore.getInstance(extensionGlobalStoragePath);
				const scoreEntry: ReviewScore = {
					id: Date.now().toString(),
					timestamp: new Date().toISOString(),
					repo: 'local',
					branch: 'n/a',
					model: getOllamaModel(vscode.workspace.getConfiguration('ollama-code-review')),
					profile: getActiveProfileName(context) ?? 'general',
					label,
					...scoreResult,
					findingCounts,
					// F-011: Analytics fields
					durationMs: Date.now() - reviewStartTime,
					reviewType,
					filesReviewed,
					categories: parseIssueCategories(review),
					findings: normalizeReviewResult(review, content),
					diff: content,
				};
				store.addScore(scoreEntry);
				void reviewCoverageProvider?.refresh();
				checkCodeHealthRegression(scoreEntry, store);
			}
			showScoreStatusBar(scoreResult.score);

			// F-018: Notifications
			const notifPayload: NotificationPayload = {
				reviewText: review,
				model: getOllamaModel(vscode.workspace.getConfiguration('ollama-code-review')),
				profile: getActiveProfileName(context) ?? 'general',
				score: scoreResult.score,
				findingCounts,
				label,
			};
			sendNotifications(notifPayload, outputChannel).catch(() => { /* already logged inside */ });

			progress.report({ message: "Displaying review..." });
			// Show review panel — pass content as the "diff" so follow-up chat has it as context
			const metrics = getLastPerformanceMetrics();
			OllamaReviewPanel.createOrShow(review, content, context, metrics ?? undefined);
		});
	}

	/**
	 * Build and execute a file-review prompt (no git diff context).
	 * Reuses the AI provider routing from getOllamaReview().
	 */
	async function getOllamaFileReview(content: string, label: string, context?: vscode.ExtensionContext, returnPromptOnly: boolean = false): Promise<string> {
		const _skillsServiceInstance = pipelineContext.getSkillsService();
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const model = getOllamaModel(config);
		const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
		const temperature = config.get<number>('temperature', 0);
		const frameworksList = (await getEffectiveFrameworks(outputChannel)).join(', ');

		let skillContext = '';
		if (_skillsServiceInstance) {
			const selectedSkills = _skillsServiceInstance.getEffectiveSkills();
			if (selectedSkills?.length > 0) {
				const skillContents = selectedSkills.map((skill, i) =>
					`### Skill ${i + 1}: ${skill.name}\n${skill.content}`
				).join('\n\n');
				skillContext = `\n\nAdditional Review Guidelines (${selectedSkills.length} skill(s) applied):\n${skillContents}\n`;
			}
		}

		let profileContext = '';
		if (context) {
			const profile = getActiveProfile(context);
			profileContext = buildProfilePromptContext(profile);
		}

		// F-012: Build knowledge base context for file reviews
		let knowledgeContext = '';
		const fileKbConfig = getKnowledgeBaseConfig();
		if (fileKbConfig.enabled) {
			try {
				const knowledge = await loadKnowledgeBase(outputChannel);
				if (knowledge) {
					knowledgeContext = formatKnowledgeForPrompt(knowledge, fileKbConfig.maxEntries);
				}
			} catch {
				// Non-fatal — continue without knowledge base
			}
		}

		// F-026: Inject rules from .ollama-review/rules/*.md (coexists with F-012)
		let rulesContext = '';
		try {
			rulesContext = await loadRulesDirectory(outputChannel);
		} catch {
			// Non-fatal — continue without rules directory
		}

		// F-032: Build Contentstack schema validation context for file reviews
		let csContext = '';
		const fileCsConfig = await getContentstackConfig();
		if (fileCsConfig.enabled) {
			try {
				const schemas = await loadContentstackSchemas(outputChannel);
				if (schemas && schemas.length > 0) {
					const parseResult = parseContentstackAccesses(content, label);
					if (parseResult.accesses.length > 0 || parseResult.contentTypeUids.length > 0) {
						const validation = validateFieldAccesses(parseResult, schemas);
						csContext = buildContentstackPromptSection(validation, parseResult, fileCsConfig);
						outputChannel.appendLine(
							`[Contentstack] File review schema validation: ${validation.stats.totalAccesses} field access(es), `
							+ `${validation.stats.invalidFields} potential mismatch(es).`
						);
					}
				}
			} catch {
				// Non-fatal — continue without Contentstack validation
			}
		}

		const prompt = `You are an expert software engineer and code reviewer with deep knowledge of **${frameworksList}**.
	${skillContext}${profileContext}${knowledgeContext}${rulesContext}${csContext}
	Review the following code and provide constructive, actionable feedback. This is a direct file review (no git diff context).
	${label}

	**Review Focus:**
	- Potential bugs or logical errors
	- Security vulnerabilities
	- Performance issues
	- Code style and readability
	- Maintainability concerns

	Use Markdown for formatting. For each finding include a severity badge (🔴 Critical / 🟠 High / 🟡 Medium / 🟢 Low) and a concrete suggestion.

	If you find no issues, respond with: "I have reviewed the code and found no significant issues."

	Code to review:
	\`\`\`
	${content}
	\`\`\``;

		if (returnPromptOnly) {
			return prompt;
		}

		// Copy the full prompt to clipboard so the user can paste it into other LLM chats immediately
		try {
			await vscode.env.clipboard.writeText(prompt);
			vscode.window.setStatusBarMessage('$(clippy) Review prompt copied to clipboard — paste into any LLM chat', 5000);
			outputChannel.appendLine('[File Review] Full prompt (with context) copied to clipboard.');
		} catch (err) {
			outputChannel.appendLine(`[File Review] Failed to copy prompt to clipboard: ${err}`);
		}

		clearPerformanceMetrics();
		const requestContext: ProviderRequestContext = {
			config,
			model,
			endpoint,
			temperature,
		};
		return providerRegistry.resolve(model).generate(prompt, requestContext, { captureMetrics: true });
	}

	/**
	 * Resolve a bare (non-relative) import specifier to a workspace file URI using
	 * the {@link MonorepoResolver}.  Handles scoped packages (`@scope/pkg/sub`)
	 * and unscoped packages (`pkg/sub`).
	 *
	 * Resolution order inside the discovered package:
	 *   1. `srcPath/<subpath>` with TS extension resolution
	 *   2. `rootPath/src/<subpath>` with TS extension resolution
	 *   3. `rootPath/<subpath>` with TS extension resolution
	 *   4. Package entry point (index file) when no subpath is specified
	 */
	async function resolveMonorepoImport(
		specifier: string,
		resolver: MonorepoResolver,
		workspaceRoot: string,
	): Promise<vscode.Uri | undefined> {
		// Split specifier into package name and optional subpath.
		// Scoped: `@scope/pkg`         → name=`@scope/pkg`, sub=undefined
		// Scoped: `@scope/pkg/utils`   → name=`@scope/pkg`, sub=`utils`
		// Unscoped: `my-lib/foo`       → name=`my-lib`,     sub=`foo`
		let pkgName: string;
		let subpath: string | undefined;

		if (specifier.startsWith('@')) {
			// Scoped package: first two segments are the name.
			const parts = specifier.split('/');
			pkgName = parts.slice(0, 2).join('/');
			subpath = parts.length > 2 ? parts.slice(2).join('/') : undefined;
		} else {
			const slashIdx = specifier.indexOf('/');
			pkgName = slashIdx === -1 ? specifier : specifier.slice(0, slashIdx);
			subpath = slashIdx === -1 ? undefined : specifier.slice(slashIdx + 1);
		}

		const pkg = await resolver.findPackageByName(pkgName, workspaceRoot);
		if (!pkg) { return undefined; }

		const wsRootUri = vscode.Uri.file(workspaceRoot);

		// Try resolving the subpath (or index) inside the package.
		const candidateRoots: string[] = [];
		if (pkg.srcPath) { candidateRoots.push(pkg.srcPath); }
		candidateRoots.push(path.join(pkg.rootPath, 'src'));
		candidateRoots.push(pkg.rootPath);

		const target = subpath ?? 'index';

		for (const root of candidateRoots) {
			const relFromWs = path.relative(workspaceRoot, path.join(root, target));
			const resolved = await resolveImport(relFromWs, '', wsRootUri);
			if (resolved) { return resolved; }
		}

		return undefined;
	}

	/**
	 * Recursively resolve local imports for a file, returning all imported file contents.
	 * Skips node_modules, already-visited files, and respects depth and budget limits.
	 *
	 * When a {@link MonorepoResolver} is provided, bare specifiers (e.g. `@myapp/shared`)
	 * that match a local workspace package are also followed.
	 */
	async function resolveImportsRecursively(
		fileUri: vscode.Uri,
		workspaceRoot: vscode.Uri,
		visited: Set<string>,
		depth: number,
		budget: { remaining: number },
		resolver?: MonorepoResolver,
		perFileLimit: number = IMPORT_PER_FILE_LIMIT,
		maxDepth: number = IMPORT_MAX_DEPTH,
	): Promise<Array<{ relativePath: string; content: string }>> {
		if (visited.has(fileUri.fsPath) || depth > maxDepth || budget.remaining <= 0) {
			return [];
		}
		visited.add(fileUri.fsPath);

		const content = await readFileContent(fileUri, perFileLimit);
		if (!content) {
			return [];
		}

		const imports = parseImports(content);
		const results: Array<{ relativePath: string; content: string }> = [];
		const relativeSrc = vscode.workspace.asRelativePath(fileUri);

		for (const imp of imports) {
			let resolved: vscode.Uri | undefined;

			if (imp.isRelative || imp.specifier.startsWith('src/')) {
				// Relative or src/-prefixed import — use standard file resolution.
				resolved = await resolveImport(imp.specifier, relativeSrc, workspaceRoot);
			} else if (resolver) {
				// Bare specifier — try monorepo workspace package resolution.
				resolved = await resolveMonorepoImport(
					imp.specifier, resolver, workspaceRoot.fsPath,
				);
			}

			if (!resolved || visited.has(resolved.fsPath)) {
				continue;
			}

			if (budget.remaining <= 0) {
				break;
			}

			const importedContent = await readFileContent(resolved, perFileLimit);
			if (!importedContent) {
				continue;
			}

			const truncated = importedContent.slice(0, Math.min(importedContent.length, budget.remaining));
			budget.remaining -= truncated.length;
			const relPath = vscode.workspace.asRelativePath(resolved);
			results.push({ relativePath: relPath, content: truncated });

			// Recurse into this file's imports
			const nested = await resolveImportsRecursively(resolved, workspaceRoot, visited, depth + 1, budget, resolver, perFileLimit, maxDepth);
			results.push(...nested);
		}

		return results;
	}

	async function buildReviewPrompt({
		diff,
		context,
		contextBundle,
		outputChannel,
		promptMode = 'default',
		impactContext,
		dependencyRiskContext,
	}: {
		diff: string;
		context?: vscode.ExtensionContext;
		contextBundle?: ContextBundle;
		outputChannel?: vscode.OutputChannel;
		promptMode?: import('../reviewPromptBuilder').ReviewPromptMode;
		impactContext?: string;
		dependencyRiskContext?: string;
	}): Promise<string> {
		const ragVectorStore = pipelineContext.getRagVectorStore();
		let ragUseOllamaEmbeddings = pipelineContext.getRagUseOllamaEmbeddings();
		const log = outputChannel ? (msg: string) => outputChannel.appendLine(msg) : () => {};
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
		let prompt = await buildSharedReviewPrompt({
			context,
			contextBundle,
			diff,
			outputChannel,
			promptMode,
			impactContext,
		});
		if (dependencyRiskContext) {
			prompt += `\n\n${dependencyRiskContext}`;
		}

		const ragConfig = getRagConfig();
		if (ragConfig.enabled && ragVectorStore && ragVectorStore.chunkCount > 0) {
			try {
				if (ragUseOllamaEmbeddings === undefined) {
					ragUseOllamaEmbeddings = await isEmbeddingModelAvailable(ragConfig.embeddingModel, endpoint);
				pipelineContext.setRagUseOllamaEmbeddings(ragUseOllamaEmbeddings);
				}

				const changedFiles: string[] = [];
				for (const line of diff.split('\n')) {
					const m = line.match(/^\+\+\+ b\/(.+)$/);
					if (m) { changedFiles.push(m[1]); }
				}

				const ragCtx = await getRagContext(
					diff,
					changedFiles,
					ragVectorStore,
					ragConfig,
					endpoint,
					ragUseOllamaEmbeddings!,
				);
				if (ragCtx.results.length > 0) {
					prompt += buildRagContextSection(ragCtx.results);
					log(`[RAG] ${ragCtx.summary}`);
				}
			} catch (err) {
				log(`[RAG] Error: ${err}`);
			}
		}

		const csConfig = await getContentstackConfig();
		if (csConfig.enabled) {
			try {
				const schemas = await loadContentstackSchemas(outputChannel);
				if (schemas && schemas.length > 0) {
					const parseResult = parseContentstackAccesses(diff, 'review-diff');
					if (parseResult.accesses.length > 0 || parseResult.contentTypeUids.length > 0) {
						const validation = validateFieldAccesses(parseResult, schemas);
						const csSection = buildContentstackPromptSection(validation, parseResult, csConfig);
						prompt += csSection;
						log(
							`[Contentstack] Schema validation: ${validation.stats.totalAccesses} field access(es), `
							+ `${validation.stats.invalidFields} potential mismatch(es), `
							+ `${validation.resolvedContentTypes.length} content type(s) resolved.`
						);
					}
				}
			} catch (err) {
				log(`[Contentstack] Error: ${err}`);
			}
		}

		return prompt;
	}

	async function getOllamaReview(
		diff: string,
		context?: vscode.ExtensionContext,
		contextBundle?: ContextBundle,
		_onChunk?: (text: string) => void,
		impactContext?: string,
		dependencyRiskContext?: string,
	): Promise<ReviewGenerationResult> {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const model = getOllamaModel(config);
		const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
		const temperature = config.get<number>('temperature', 0);
		const provider = providerRegistry.resolve(model);
		const prompt = await buildReviewPrompt({
			diff,
			context,
			contextBundle,
			outputChannel,
			impactContext,
			dependencyRiskContext,
		});

		// Copy the full prompt (with all context) to clipboard so the user can paste it into other LLM chats immediately
		try {
			await vscode.env.clipboard.writeText(prompt);
			vscode.window.setStatusBarMessage('$(clippy) Review prompt copied to clipboard — paste into any LLM chat', 5000);
			outputChannel.appendLine('[Review] Full prompt (with context) copied to clipboard.');
		} catch (err) {
			outputChannel.appendLine(`[Review] Failed to copy prompt to clipboard: ${err}`);
		}

		const cacheSettings = getReviewCacheSettings(config);
		const cacheStore = context?.globalStorageUri?.fsPath
			? ReviewCacheStore.getInstance(context.globalStorageUri.fsPath)
			: undefined;
		const cacheKey = createReviewCacheKey({
			prompt,
			model,
			endpoint,
			temperature,
			providerName: provider.name,
		});

		if (cacheStore) {
			const cached = cacheStore.get(cacheKey, cacheSettings);
			if (cached) {
				outputChannel.appendLine(`[Review Cache] Hit for ${model}; reused review from ${cached.createdAt}.`);
				vscode.window.setStatusBarMessage('$(database) Review loaded from cache', 5000);
				setLastPerformanceMetrics({
					model,
					provider: provider.name as PerformanceMetrics['provider'],
					activeProfile: context ? getActiveProfileName(context) : undefined,
					cached: true,
					cacheCreatedAt: cached.createdAt,
					cacheHitCount: cached.hitCount,
				});
				const cachedReview = applyReviewNoiseFilter(
					normalizeReviewResult(cached.rawResponse || cached.reviewText, diff),
					config,
				);
				const cachedReviewText = renderValidatedReviewMarkdown(cachedReview.structuredReview);
				if (cachedReview.suppressedCount > 0) {
					outputChannel.appendLine(`[Review Noise Filter] Suppressed ${cachedReview.suppressedCount} build-verifiable finding(s) from cached review.`);
				}
				if (_onChunk) {
					_onChunk(cachedReviewText);
				}
				return {
					reviewText: cachedReviewText,
					rawResponse: cached.rawResponse,
					reviewPrompt: cached.reviewPrompt,
					structuredReview: cachedReview.structuredReview,
					cached: true,
					cacheCreatedAt: cached.createdAt,
					cacheHitCount: cached.hitCount,
				};
			}
		}

		// Clear previous metrics before the API call
		clearPerformanceMetrics();
		const requestContext: ProviderRequestContext = {
			config,
			model,
			endpoint,
			temperature,
		};
		const rawResponse = await provider.generate(prompt, requestContext, {
			captureMetrics: true,
			responseFormat: 'structured-review',
		});
		const filterResult = applyReviewNoiseFilter(normalizeReviewResult(rawResponse, diff), config);
		const structuredReview = filterResult.structuredReview;
		if (filterResult.suppressedCount > 0) {
			outputChannel.appendLine(`[Review Noise Filter] Suppressed ${filterResult.suppressedCount} build-verifiable finding(s).`);
		}
		const reviewText = renderValidatedReviewMarkdown(structuredReview);
		if (_onChunk) {
			_onChunk(reviewText);
		}

		if (cacheStore) {
			cacheStore.set({
				key: cacheKey,
				model,
				providerName: provider.name,
				promptHash: createPromptHash(prompt),
				reviewText,
				rawResponse,
				reviewPrompt: prompt,
				structuredReview,
			}, cacheSettings);
			outputChannel.appendLine(`[Review Cache] Stored result for ${model}.`);
		}

		return {
			reviewText,
			rawResponse,
			reviewPrompt: prompt,
			structuredReview,
		};
	}

	return {
		getGitAPI,
		renderSecretScannerMarkdown,
		buildReviewPlanForDiff,
		runReview,
		runFileReview,
		getOllamaFileReview,
		resolveImportsRecursively,
		getOllamaReview,
	};
}
