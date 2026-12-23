import type { CliFinding, Severity } from './findings';

export interface LiveExpectedFinding {
  severity?: Severity;
  file?: string;
  line?: number;
  keywords: string[];
}

export interface LiveBenchmarkCase {
  id: string;
  diff: string;
  expected: LiveExpectedFinding[];
  clean?: boolean;
}

export interface LiveBenchmarkReview {
  findings: CliFinding[];
  durationMs: number;
  error?: string;
}

export interface LiveBenchmarkCaseResult {
  caseId: string;
  expected: number;
  matched: number;
  falsePositives: number;
  anchored: number;
  totalActual: number;
  score: number;
  durationMs: number;
  error?: string;
}

export interface LiveSeverityMetric {
  expected: number;
  matched: number;
  recall: number;
}

export interface LiveBenchmarkSummary {
  totalCases: number;
  totalExpected: number;
  totalMatched: number;
  recall: number;
  falsePositiveRate: number;
  anchorAccuracy: number;
  averageScore: number;
  totalDurationMs: number;
  severityMetrics: Partial<Record<Severity, LiveSeverityMetric>>;
  cases: LiveBenchmarkCaseResult[];
}

export interface LiveBenchmarkReport {
  version: 1;
  model: string;
  provider: string;
  promptVersion: string;
  createdAt: string;
  summary: LiveBenchmarkSummary;
}

export interface LiveBenchmarkDelta {
  recall: number;
  criticalRecall: number;
  highRecall: number;
  anchorAccuracy: number;
  falsePositiveRate: number;
  averageScore: number;
}

export interface LiveBenchmarkComparison {
  baseline: LiveBenchmarkReport;
  deltas: LiveBenchmarkDelta;
  regressions: string[];
}

export type LiveBenchmarkRunner = (benchmarkCase: LiveBenchmarkCase) => Promise<LiveBenchmarkReview>;

export async function runLiveBenchmark(
  cases: readonly LiveBenchmarkCase[],
  runner: LiveBenchmarkRunner,
): Promise<Record<string, LiveBenchmarkReview>> {
  const reviews: Record<string, LiveBenchmarkReview> = {};
  for (const benchmarkCase of cases) {
    const startedAt = Date.now();
    try {
      reviews[benchmarkCase.id] = await runner(benchmarkCase);
    } catch (error) {
      reviews[benchmarkCase.id] = {
        findings: [],
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return reviews;
}

export function evaluateLiveBenchmark(
  cases: readonly LiveBenchmarkCase[],
  reviews: Record<string, LiveBenchmarkReview>,
): LiveBenchmarkSummary {
  const results: LiveBenchmarkCaseResult[] = [];
  const expectedBySeverity: Partial<Record<Severity, number>> = {};
  const matchedBySeverity: Partial<Record<Severity, number>> = {};
  let totalExpected = 0;
  let totalMatched = 0;
  let totalFalsePositives = 0;
  let totalActual = 0;
  let totalAnchored = 0;

  for (const benchmarkCase of cases) {
    const review = reviews[benchmarkCase.id] ?? { findings: [], durationMs: 0 };
    const actual = review.findings;
    const used = new Set<number>();
    let matched = 0;

    for (const expected of benchmarkCase.expected) {
      if (expected.severity) {
        expectedBySeverity[expected.severity] = (expectedBySeverity[expected.severity] ?? 0) + 1;
      }
      const index = actual.findIndex((finding, actualIndex) => {
        if (used.has(actualIndex)) { return false; }
        if (expected.severity && finding.severity !== expected.severity) { return false; }
        if (expected.file && normalizePath(finding.file) !== normalizePath(expected.file)) { return false; }
        if (expected.line !== undefined && finding.line !== expected.line) { return false; }
        const message = finding.message.toLowerCase();
        return expected.keywords.length === 0 || expected.keywords.some(keyword => message.includes(keyword.toLowerCase()));
      });
      if (index >= 0) {
        used.add(index);
        matched++;
        if (expected.severity) {
          matchedBySeverity[expected.severity] = (matchedBySeverity[expected.severity] ?? 0) + 1;
        }
      }
    }

    const falsePositives = actual.length - used.size;
    const anchored = actual.filter(finding => Boolean(finding.file && finding.line)).length;
    const score = benchmarkCase.expected.length === 0
      ? (actual.length === 0 ? 1 : 0)
      : matched / benchmarkCase.expected.length;
    results.push({
      caseId: benchmarkCase.id,
      expected: benchmarkCase.expected.length,
      matched,
      falsePositives,
      anchored,
      totalActual: actual.length,
      score,
      durationMs: review.durationMs,
      error: review.error,
    });
    totalExpected += benchmarkCase.expected.length;
    totalMatched += matched;
    totalFalsePositives += falsePositives;
    totalActual += actual.length;
    totalAnchored += anchored;
  }

  const severityMetrics: Partial<Record<Severity, LiveSeverityMetric>> = {};
  for (const severity of ['critical', 'high', 'medium', 'low', 'info'] as const) {
    const expected = expectedBySeverity[severity] ?? 0;
    if (expected === 0) { continue; }
    const matched = matchedBySeverity[severity] ?? 0;
    severityMetrics[severity] = { expected, matched, recall: matched / expected };
  }

  return {
    totalCases: cases.length,
    totalExpected,
    totalMatched,
    recall: totalExpected === 0 ? 1 : totalMatched / totalExpected,
    falsePositiveRate: totalActual === 0 ? 0 : totalFalsePositives / totalActual,
    anchorAccuracy: totalActual === 0 ? 1 : totalAnchored / totalActual,
    averageScore: results.length === 0 ? 0 : results.reduce((sum, result) => sum + result.score, 0) / results.length,
    totalDurationMs: results.reduce((sum, result) => sum + result.durationMs, 0),
    severityMetrics,
    cases: results,
  };
}

export function createLiveBenchmarkReport(
  cases: readonly LiveBenchmarkCase[],
  reviews: Record<string, LiveBenchmarkReview>,
  metadata: { model: string; provider: string; promptVersion?: string; createdAt?: string },
): LiveBenchmarkReport {
  return {
    version: 1,
    model: metadata.model,
    provider: metadata.provider,
    promptVersion: metadata.promptVersion || 'default',
    createdAt: metadata.createdAt ?? new Date().toISOString(),
    summary: evaluateLiveBenchmark(cases, reviews),
  };
}

export function compareLiveBenchmarkReports(
  current: LiveBenchmarkReport,
  baseline: LiveBenchmarkReport,
): LiveBenchmarkComparison {
  if (current.model !== baseline.model || current.provider !== baseline.provider || current.promptVersion !== baseline.promptVersion) {
    throw new Error('Baseline metadata does not match the current model, provider, and prompt version.');
  }

  const currentCritical = current.summary.severityMetrics.critical?.recall ?? 1;
  const baselineCritical = baseline.summary.severityMetrics.critical?.recall ?? 1;
  const currentHigh = current.summary.severityMetrics.high?.recall ?? 1;
  const baselineHigh = baseline.summary.severityMetrics.high?.recall ?? 1;
  const deltas: LiveBenchmarkDelta = {
    recall: current.summary.recall - baseline.summary.recall,
    criticalRecall: currentCritical - baselineCritical,
    highRecall: currentHigh - baselineHigh,
    anchorAccuracy: current.summary.anchorAccuracy - baseline.summary.anchorAccuracy,
    falsePositiveRate: current.summary.falsePositiveRate - baseline.summary.falsePositiveRate,
    averageScore: current.summary.averageScore - baseline.summary.averageScore,
  };
  const regressions: string[] = [];

  if (deltas.recall < 0) { regressions.push('Overall recall decreased.'); }
  if (deltas.criticalRecall < 0) { regressions.push('Critical recall decreased.'); }
  if (deltas.highRecall < 0) { regressions.push('High recall decreased.'); }
  if (deltas.anchorAccuracy < 0) { regressions.push('Anchor accuracy decreased.'); }
  if (deltas.falsePositiveRate > 0) { regressions.push('False-positive rate increased.'); }
  if (deltas.averageScore < 0) { regressions.push('Average case score decreased.'); }

  for (const result of current.summary.cases) {
    const previous = baseline.summary.cases.find(item => item.caseId === result.caseId);
    if (result.error) {
      regressions.push(result.caseId + ': ' + result.error);
    } else if (!previous && result.score < 1) {
      regressions.push(result.caseId + ': new case did not pass.');
    } else if (previous && result.score < previous.score) {
      regressions.push(result.caseId + ': case score decreased.');
    }
  }

  return { baseline, deltas, regressions };
}

export function parseLiveBenchmarkReport(text: string): LiveBenchmarkReport {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Benchmark baseline must be a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  const summary = record.summary as Record<string, unknown> | undefined;
  const numericSummaryFields = [
    'totalCases',
    'totalExpected',
    'totalMatched',
    'recall',
    'falsePositiveRate',
    'anchorAccuracy',
    'averageScore',
    'totalDurationMs',
  ];
  if (
    record.version !== 1 ||
    typeof record.model !== 'string' ||
    typeof record.provider !== 'string' ||
    typeof record.promptVersion !== 'string' ||
    typeof record.createdAt !== 'string' ||
    !summary ||
    !Array.isArray(summary.cases) ||
    !summary.severityMetrics ||
    typeof summary.severityMetrics !== 'object' ||
    numericSummaryFields.some(field => typeof summary[field] !== 'number')
  ) {
    throw new Error('Benchmark baseline has an invalid schema.');
  }
  return parsed as LiveBenchmarkReport;
}

export function formatLiveBenchmarkReport(
  report: LiveBenchmarkReport,
  comparison?: LiveBenchmarkComparison,
): string {
  const baseline = comparison?.baseline;
  const lines = [
    '## Live Review Benchmark — ' + report.model,
    '',
    '- Provider: ' + report.provider,
    '- Prompt version: ' + report.promptVersion,
    '- Cases: ' + report.summary.totalCases,
    '',
    '| Metric | Current | Baseline | Delta |',
    '|---|---:|---:|---:|',
  ];
  const metrics: Array<[string, number, number | undefined, number | undefined]> = [
    ['Recall', report.summary.recall, baseline?.summary.recall, comparison?.deltas.recall],
    ['Critical recall', report.summary.severityMetrics.critical?.recall ?? 1, baseline?.summary.severityMetrics.critical?.recall ?? 1, comparison?.deltas.criticalRecall],
    ['High recall', report.summary.severityMetrics.high?.recall ?? 1, baseline?.summary.severityMetrics.high?.recall ?? 1, comparison?.deltas.highRecall],
    ['Anchor accuracy', report.summary.anchorAccuracy, baseline?.summary.anchorAccuracy, comparison?.deltas.anchorAccuracy],
    ['False-positive rate', report.summary.falsePositiveRate, baseline?.summary.falsePositiveRate, comparison?.deltas.falsePositiveRate],
    ['Average case score', report.summary.averageScore, baseline?.summary.averageScore, comparison?.deltas.averageScore],
  ];
  for (const [label, current, previous, delta] of metrics) {
    lines.push('| ' + label + ' | ' + percent(current) + ' | ' + (previous === undefined ? '—' : percent(previous)) + ' | ' + (delta === undefined ? '—' : formatDelta(delta)) + ' |');
  }

  if (comparison) {
    lines.push('', '### Regressions', '');
    if (comparison.regressions.length === 0) {
      lines.push('- None');
    } else {
      for (const regression of comparison.regressions) {
        lines.push('- ' + regression);
      }
    }
  }

  lines.push('', '### Cases', '', '| Case | Score | Error |', '|---|---:|---|');
  for (const result of report.summary.cases) {
    lines.push('| ' + escapeMarkdown(result.caseId) + ' | ' + percent(result.score) + ' | ' + escapeMarkdown(result.error ?? '') + ' |');
  }
  return lines.join('\n') + '\n';
}

function normalizePath(value: string | undefined): string {
  return (value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

function percent(value: number): string {
  return (value * 100).toFixed(1) + '%';
}

function formatDelta(value: number): string {
  return (value >= 0 ? '+' : '') + percent(value);
}

function escapeMarkdown(value: string): string {
  return value.replace(/\|/g, '\\|');
}
