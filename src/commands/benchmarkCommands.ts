import * as vscode from 'vscode';
import { type CommandContext } from './commandContext';
import { builtInBenchmarkCases, formatBenchmarkReport, loadBenchmarkCases, runBenchmark, type BenchmarkCase, type BenchmarkSummary } from '../benchmark';
import { AgentFileStore } from '../agent/persistence';
import type { EvaluationRunMetrics } from '../core/observability';
import { normalizeReviewResult, toLegacyReviewFinding } from '../reviewFindings';
import { getOllamaModel } from '../utils';
import { providerRegistry } from '../providers';

function buildBenchmarkPrompt(diff: string): string {
	return [
		'You are participating in a code review benchmark.',
		'Return ONLY a JSON object with this shape:',
		'{"findings":[{"severity":"critical|high|medium|low|info","file":"path","line":1,"title":"short title","summary":"details"}]}',
		'Do not wrap the JSON in markdown fences. If there are no issues, return {"findings":[]}.',
		'',
		'Diff to review:',
		diff,
	].join('\n');
}

export function registerBenchmarkCommands(commandContext: CommandContext): vscode.Disposable[] {
	const runReviewBenchmarkCommand = vscode.commands.registerCommand(
		'ollama-code-review.runReviewBenchmark',
		async () => {
			const source = await vscode.window.showQuickPick([
				{ label: 'Built-in smoke set', description: '3 small cases: injection, missing await, clean rename', id: 'builtin' },
				{ label: 'Open benchmark JSON file...', description: 'Run your own labeled cases', id: 'file' },
			], { placeHolder: 'Choose benchmark cases' });
			if (!source) { return; }

			let cases: BenchmarkCase[];
			if (source.id === 'builtin') {
				cases = builtInBenchmarkCases;
			} else {
				const picked = await vscode.window.showOpenDialog({
					canSelectMany: false,
					filters: { 'Benchmark JSON': ['json'] },
					title: 'Open benchmark cases',
				});
				if (!picked?.[0]) { return; }
				try {
					const text = Buffer.from(await vscode.workspace.fs.readFile(picked[0])).toString('utf8');
					cases = loadBenchmarkCases(text);
				} catch (err) {
					vscode.window.showErrorMessage('Could not load benchmark cases: ' + (err instanceof Error ? err.message : String(err)));
					return;
				}
			}

			const config = vscode.workspace.getConfiguration('ollama-code-review');
			const currentModel = getOllamaModel(config);
			const modelInput = await vscode.window.showInputBox({
				prompt: 'Models to benchmark (comma-separated)',
				value: currentModel,
				placeHolder: 'e.g. qwen2.5-coder:14b, gemma4:31b-cloud',
			});
			if (!modelInput) { return; }
			const models = modelInput.split(',').map(value => value.trim()).filter(Boolean);
			if (models.length === 0) {
				vscode.window.showWarningMessage('Enter at least one model.');
				return;
			}

			const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
			const temperature = config.get<number>('temperature', 0);
			const reports: string[] = ['# Review Quality Lab', '', 'Cases: ' + cases.length + ' | Models: ' + models.join(', ')];

			for (const model of models) {
				let provider;
				try {
					provider = providerRegistry.resolve(model);
				} catch (err) {
					reports.push('## ' + model + '\n\nCould not resolve provider: ' + (err instanceof Error ? err.message : String(err)));
					continue;
				}

				try {
					const result = await vscode.window.withProgress({
						location: vscode.ProgressLocation.Notification,
						title: 'Review Quality Lab: ' + model,
						cancellable: false,
					}, async progress => {
						return runBenchmark(cases, model, async benchmarkCase => {
							const startedAt = Date.now();
							const raw = await provider.generate(buildBenchmarkPrompt(benchmarkCase.diff), {
								config,
								model,
								endpoint,
								temperature,
							}, { captureMetrics: true, responseFormat: 'structured-review' });
							const normalized = normalizeReviewResult(raw, benchmarkCase.diff);
							return {
								findings: normalized.findings.map(toLegacyReviewFinding),
								durationMs: Date.now() - startedAt,
							};
						}, progressInfo => {
							progress.report({
								message: progressInfo.completed + '/' + progressInfo.total + ' ' + progressInfo.caseId,
								increment: 100 / progressInfo.total,
							});
						});
					});
					reports.push(formatBenchmarkReport(result.summary));
					persistEvaluationRun(commandContext, config, provider.name, model, result.summary);
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					commandContext.outputChannel.appendLine('[Benchmark] ' + model + ' failed: ' + message);
					reports.push('## ' + model + '\n\nBenchmark failed: ' + message);
				}
			}

			const doc = await vscode.workspace.openTextDocument({
				content: reports.join('\n---\n\n') + '\n',
				language: 'markdown',
			});
			await vscode.window.showTextDocument(doc, { preview: true });
		},
	);

	return [runReviewBenchmarkCommand];
}

function persistEvaluationRun(
	commandContext: CommandContext,
	config: vscode.WorkspaceConfiguration,
	provider: string,
	model: string,
	summary: BenchmarkSummary,
): void {
	if (!config.get<boolean>('agentPersistence.enabled', false)) {
		return;
	}
	const storagePath = commandContext.getGlobalStoragePath();
	if (!storagePath) {
		return;
	}
	const store = new AgentFileStore(storagePath);
	const run: EvaluationRunMetrics = {
		provider,
		model,
		totalCases: summary.totalCases,
		totalExpected: summary.totalExpected,
		totalMatched: summary.totalMatched,
		totalDurationMs: summary.totalDurationMs,
		cases: summary.cases.map(result => ({
			totalActual: result.totalActual,
			anchored: result.anchored,
			falsePositives: result.falsePositives,
			score: result.score,
			durationMs: result.durationMs,
		})),
	};
	store.saveEvaluationRuns([...store.loadEvaluationRuns(), run]);
}
