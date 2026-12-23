import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  appendBenchmarkReport,
  benchmarkHistoryToEvaluationRuns,
  createBenchmarkHistory,
  formatBenchmarkHistory,
  parseBenchmarkHistory,
  selectBenchmarkBaseline,
} from '../benchmarkHistory';
import {
  formatBenchmarkSchedulePlan,
  parseBenchmarkSchedule,
  planBenchmarkSchedule,
} from '../benchmarkSchedule';
import { liveBenchmarkCases } from '../liveBenchmarkCases';
import { createLiveBenchmarkReport, type LiveBenchmarkReport } from '../liveBenchmark';

function makeReport(createdAt: string, model = 'mock-model'): LiveBenchmarkReport {
  const cases = liveBenchmarkCases.slice(0, 1);
  return createLiveBenchmarkReport(cases, {
    'sql-injection': { findings: [], durationMs: 1 },
  }, { model, provider: 'ollama', promptVersion: 'default', createdAt });
}

test('benchmark history caps runs, round-trips, and selects matching baseline', () => {
  const first = makeReport('2026-01-01T00:00:00.000Z', 'model-a');
  const second = makeReport('2026-01-02T00:00:00.000Z', 'model-a');
  const other = makeReport('2026-01-03T00:00:00.000Z', 'model-b');
  let history = createBenchmarkHistory([second, first]);
  assert.deepEqual(history.runs.map(run => run.createdAt), [first.createdAt, second.createdAt]);
  history = appendBenchmarkReport(history, other, 2);
  assert.equal(history.runs.length, 2);
  assert.equal(history.runs[0].createdAt, second.createdAt);

  const selected = selectBenchmarkBaseline(history, {
    model: 'model-a',
    provider: 'ollama',
    promptVersion: 'default',
  });
  assert.equal(selected?.createdAt, second.createdAt);
  const parsed = parseBenchmarkHistory(JSON.stringify(history));
  assert.deepEqual(parsed, history);
  assert.match(formatBenchmarkHistory(parsed), /model-a/);
});

test('benchmark history adapts to evaluation observability runs', () => {
  const history = createBenchmarkHistory([makeReport('2026-01-01T00:00:00.000Z')]);
  const runs = benchmarkHistoryToEvaluationRuns(history);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].provider, 'ollama');
  assert.equal(runs[0].model, 'mock-model');
  assert.equal(runs[0].totalCases, 1);
  assert.equal(runs[0].cases[0].totalActual, 0);
});

test('schedule planner reports due and disabled states without executing', () => {
  const schedule = parseBenchmarkSchedule(JSON.stringify({
    version: 1,
    enabled: true,
    intervalMinutes: 60,
    targets: [{ model: 'mock-model', provider: 'ollama' }],
    historyPath: 'history.json',
  }));
  const history = createBenchmarkHistory([makeReport('2026-01-01T00:00:00.000Z')]);
  const early = planBenchmarkSchedule(schedule, history, new Date('2026-01-01T00:30:00.000Z'));
  assert.equal(early.due, false);
  assert.equal(early.nextRunAt, '2026-01-01T01:00:00.000Z');
  const due = planBenchmarkSchedule(schedule, history, new Date('2026-01-01T01:00:00.000Z'));
  assert.equal(due.due, true);
  assert.match(formatBenchmarkSchedulePlan(due), /due/);

  const disabled = planBenchmarkSchedule({ ...schedule, enabled: false }, history);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.due, false);
  assert.equal(disabled.nextRunAt, undefined);
});

test('schedule planner tracks each target independently', () => {
  const schedule = parseBenchmarkSchedule(JSON.stringify({
    version: 1,
    enabled: true,
    intervalMinutes: 60,
    targets: [
      { model: 'model-a', provider: 'ollama' },
      { model: 'model-b', provider: 'ollama' },
    ],
    historyPath: 'history.json',
  }));
  const history = createBenchmarkHistory([
    makeReport('2026-01-01T00:00:00.000Z', 'model-a'),
    makeReport('2026-01-01T00:30:00.000Z', 'model-b'),
  ]);
  const plan = planBenchmarkSchedule(schedule, history, new Date('2026-01-01T01:00:00.000Z'));
  assert.equal(plan.due, true);
  assert.equal(plan.targets.find(target => target.model === 'model-a')?.due, true);
  assert.equal(plan.targets.find(target => target.model === 'model-b')?.due, false);
  assert.equal(plan.nextRunAt, '2026-01-01T01:00:00.000Z');
});

test('schedule parser rejects invalid targets and intervals', () => {
  assert.throws(() => parseBenchmarkSchedule(JSON.stringify({
    version: 1,
    enabled: true,
    intervalMinutes: 0,
    targets: [{ model: 'mock-model', provider: 'ollama' }],
    historyPath: 'history.json',
  })), /invalid schema/);
  assert.throws(() => parseBenchmarkSchedule(JSON.stringify({
    version: 1,
    enabled: true,
    intervalMinutes: 60,
    targets: [
      { model: 'mock-model', provider: 'ollama' },
      { model: 'mock-model', provider: 'ollama' },
    ],
    historyPath: 'history.json',
  })), /unique/);
});
