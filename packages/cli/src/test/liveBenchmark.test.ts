import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createFinding, type Severity } from '../findings';
import { liveBenchmarkCases } from '../liveBenchmarkCases';
import {
  compareLiveBenchmarkReports,
  createLiveBenchmarkReport,
  formatLiveBenchmarkReport,
  parseLiveBenchmarkReport,
  runLiveBenchmark,
} from '../liveBenchmark';

const metadata = {
  model: 'mock-model',
  provider: 'ollama',
  promptVersion: 'default',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function finding(severity: Severity, message: string, file: string): ReturnType<typeof createFinding> {
  return createFinding({ severity, message, file, line: 2 });
}

async function createMockReport() {
  const reviews = await runLiveBenchmark(liveBenchmarkCases, async benchmarkCase => ({
    findings: benchmarkCase.expected.map(expected => finding(
      expected.severity ?? 'medium',
      expected.keywords.join(' '),
      expected.file ?? 'src/unknown.ts',
    )),
    durationMs: 1,
  }));
  return createLiveBenchmarkReport(liveBenchmarkCases, reviews, metadata);
}

test('live benchmark evaluates mocked provider responses', async () => {
  const report = await createMockReport();
  assert.equal(report.summary.totalCases, 10);
  assert.equal(report.summary.recall, 1);
  assert.equal(report.summary.falsePositiveRate, 0);
  assert.equal(report.summary.anchorAccuracy, 1);
  assert.equal(report.summary.severityMetrics.critical?.recall, 1);
  assert.equal(report.summary.severityMetrics.high?.recall, 1);
});

test('live runner records provider errors without aborting other cases', async () => {
  const reviews = await runLiveBenchmark(liveBenchmarkCases.slice(0, 2), async benchmarkCase => {
    if (benchmarkCase.id === 'sql-injection') { throw new Error('provider down'); }
    return { findings: [], durationMs: 1 };
  });
  assert.match(reviews['sql-injection'].error ?? '', /provider down/);
  assert.equal(reviews['missing-await'].error, undefined);
});

test('baseline comparison detects regressions and round-trips', async () => {
  const baseline = await createMockReport();
  const currentReviews = await runLiveBenchmark(liveBenchmarkCases, async () => ({ findings: [], durationMs: 1 }));
  const current = createLiveBenchmarkReport(liveBenchmarkCases, currentReviews, metadata);
  const comparison = compareLiveBenchmarkReports(current, baseline);
  assert.ok(comparison.deltas.recall < 0);
  assert.ok(comparison.deltas.criticalRecall < 0);
  assert.ok(comparison.regressions.some(regression => regression.includes('Critical recall')));
  assert.ok(comparison.regressions.some(regression => regression.includes('case score decreased')));

  const parsed = parseLiveBenchmarkReport(JSON.stringify(baseline));
  const unchanged = compareLiveBenchmarkReports(baseline, parsed);
  assert.deepEqual(unchanged.regressions, []);
  assert.match(formatLiveBenchmarkReport(baseline, unchanged), /Live Review Benchmark/);
  assert.match(formatLiveBenchmarkReport(baseline, unchanged), /None/);
});

test('baseline parser rejects missing metrics', () => {
  assert.throws(
    () => parseLiveBenchmarkReport(JSON.stringify({
      version: 1,
      model: 'mock-model',
      provider: 'ollama',
      promptVersion: 'default',
      createdAt: metadata.createdAt,
      summary: { cases: [] },
    })),
    /invalid schema/,
  );
});

test('baseline metadata mismatch is rejected', async () => {
  const baseline = await createMockReport();
  assert.throws(
    () => compareLiveBenchmarkReports(baseline, { ...baseline, model: 'another-model' }),
    /metadata does not match/,
  );
});
