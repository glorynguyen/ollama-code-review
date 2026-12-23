import type { EvaluationRunMetrics } from '../../../src/core/observability';
import { parseLiveBenchmarkReport, type LiveBenchmarkReport } from './liveBenchmark';

export interface BenchmarkHistoryFile {
  version: 1;
  runs: LiveBenchmarkReport[];
}

export const DEFAULT_BENCHMARK_HISTORY_LIMIT = 50;

export function createBenchmarkHistory(
  runs: readonly LiveBenchmarkReport[] = [],
  maxRuns = DEFAULT_BENCHMARK_HISTORY_LIMIT,
): BenchmarkHistoryFile {
  return { version: 1, runs: normalizeRuns(runs, maxRuns) };
}

export function appendBenchmarkReport(
  history: BenchmarkHistoryFile,
  report: LiveBenchmarkReport,
  maxRuns = DEFAULT_BENCHMARK_HISTORY_LIMIT,
): BenchmarkHistoryFile {
  return createBenchmarkHistory([...history.runs, report], maxRuns);
}

export function parseBenchmarkHistory(text: string): BenchmarkHistoryFile {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Benchmark history must be a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.runs)) {
    throw new Error('Benchmark history has an invalid schema.');
  }
  return { version: 1, runs: normalizeRuns(record.runs) };
}

export function selectBenchmarkBaseline(
  history: BenchmarkHistoryFile,
  metadata: { model: string; provider: string; promptVersion: string },
): LiveBenchmarkReport | undefined {
  const matches = history.runs.filter(run =>
    run.model === metadata.model &&
    run.provider === metadata.provider &&
    run.promptVersion === metadata.promptVersion
  );
  return matches[matches.length - 1];
}

export function benchmarkHistoryToEvaluationRuns(history: BenchmarkHistoryFile): EvaluationRunMetrics[] {
  return history.runs.map(report => ({
    provider: report.provider,
    model: report.model,
    totalCases: report.summary.totalCases,
    totalExpected: report.summary.totalExpected,
    totalMatched: report.summary.totalMatched,
    totalDurationMs: report.summary.totalDurationMs,
    cases: report.summary.cases.map(result => ({
      totalActual: result.totalActual,
      anchored: result.anchored,
      falsePositives: result.falsePositives,
      score: result.score,
      durationMs: result.durationMs,
    })),
  }));
}

export function formatBenchmarkHistory(history: BenchmarkHistoryFile): string {
  const lines = [
    '## Benchmark History',
    '',
    '| Created | Model | Provider | Prompt | Cases | Recall | False positives | Anchor accuracy | Avg score |',
    '|---|---|---|---|---:|---:|---:|---:|---:|',
  ];
  for (const run of history.runs) {
    lines.push([
      run.createdAt,
      escapeMarkdown(run.model),
      escapeMarkdown(run.provider),
      escapeMarkdown(run.promptVersion),
      run.summary.totalCases,
      percent(run.summary.recall),
      percent(run.summary.falsePositiveRate),
      percent(run.summary.anchorAccuracy),
      percent(run.summary.averageScore),
    ].join(' | '));
  }
  if (history.runs.length === 0) {
    lines.push('', 'No benchmark runs recorded.');
  }
  return lines.join('\n') + '\n';
}

function normalizeRuns(runs: readonly LiveBenchmarkReport[], maxRuns?: number): LiveBenchmarkReport[] {
  if (maxRuns !== undefined && (!Number.isInteger(maxRuns) || maxRuns < 1)) {
    throw new Error('Benchmark history limit must be a positive integer.');
  }
  const validated = runs.map(run => parseLiveBenchmarkReport(JSON.stringify(run)));
  validated.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return maxRuns === undefined ? validated : validated.slice(-maxRuns);
}

function percent(value: number): string {
  return (value * 100).toFixed(1) + '%';
}

function escapeMarkdown(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
