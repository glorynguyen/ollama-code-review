import type { BenchmarkHistoryFile } from './benchmarkHistory';

export interface BenchmarkScheduleTarget {
  model: string;
  provider: string;
}

export interface BenchmarkScheduleFile {
  version: 1;
  enabled: boolean;
  intervalMinutes: number;
  targets: BenchmarkScheduleTarget[];
  historyPath: string;
}

export interface BenchmarkScheduleTargetPlan extends BenchmarkScheduleTarget {
  due: boolean;
  nextRunAt?: string;
}

export interface BenchmarkSchedulePlan {
  enabled: boolean;
  due: boolean;
  nextRunAt?: string;
  targets: BenchmarkScheduleTargetPlan[];
}

export function parseBenchmarkSchedule(text: string): BenchmarkScheduleFile {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Benchmark schedule must be a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.enabled !== 'boolean' ||
    typeof record.intervalMinutes !== 'number' ||
    !Number.isFinite(record.intervalMinutes) ||
    record.intervalMinutes <= 0 ||
    !Array.isArray(record.targets) ||
    record.targets.length === 0 ||
    typeof record.historyPath !== 'string' ||
    !record.historyPath.trim()
  ) {
    throw new Error('Benchmark schedule has an invalid schema.');
  }
  const targets = record.targets.map((value, index) => {
    if (!value || typeof value !== 'object') {
      throw new Error('Benchmark schedule target ' + (index + 1) + ' is invalid.');
    }
    const target = value as Record<string, unknown>;
    if (typeof target.model !== 'string' || !target.model.trim() || typeof target.provider !== 'string' || !target.provider.trim()) {
      throw new Error('Benchmark schedule target ' + (index + 1) + ' needs model and provider.');
    }
    return { model: target.model.trim(), provider: target.provider.trim() };
  });
  const uniqueTargets = new Set(targets.map(target => target.provider + ':' + target.model));
  if (uniqueTargets.size !== targets.length) {
    throw new Error('Benchmark schedule targets must be unique.');
  }
  return {
    version: 1,
    enabled: record.enabled,
    intervalMinutes: record.intervalMinutes,
    targets,
    historyPath: record.historyPath.trim(),
  };
}

export function planBenchmarkSchedule(
  schedule: BenchmarkScheduleFile,
  history: BenchmarkHistoryFile,
  now = new Date(),
): BenchmarkSchedulePlan {
  if (!schedule.enabled) {
    return {
      enabled: false,
      due: false,
      targets: schedule.targets.map(target => ({ ...target, due: false })),
    };
  }
  const nowMs = now.getTime();
  const targets = schedule.targets.map(target => {
    const matchingRuns = history.runs.filter(run => run.model === target.model && run.provider === target.provider);
    const latest = matchingRuns[matchingRuns.length - 1];
    const nextRunMs = latest ? Date.parse(latest.createdAt) + schedule.intervalMinutes * 60_000 : nowMs;
    if (!Number.isFinite(nextRunMs)) {
      throw new Error('Benchmark history contains an invalid createdAt timestamp.');
    }
    return {
      ...target,
      due: nextRunMs <= nowMs,
      nextRunAt: new Date(nextRunMs).toISOString(),
    };
  });
  const nextRunTimes = targets.map(target => Date.parse(target.nextRunAt ?? '')).filter(Number.isFinite);
  return {
    enabled: true,
    due: targets.some(target => target.due),
    nextRunAt: nextRunTimes.length > 0 ? new Date(Math.min(...nextRunTimes)).toISOString() : undefined,
    targets,
  };
}

export function formatBenchmarkSchedulePlan(plan: BenchmarkSchedulePlan): string {
  const lines = [
    '## Benchmark Schedule Plan',
    '',
    '- Enabled: ' + (plan.enabled ? 'yes' : 'no'),
    '- Due: ' + (plan.due ? 'yes' : 'no'),
    '- Next run: ' + (plan.nextRunAt ?? 'disabled'),
    '- Targets: ' + (plan.targets.length === 0 ? 'none' : plan.targets.map(target => target.provider + '/' + target.model).join(', ')),
    '',
  ];
  if (!plan.enabled) {
    lines.push('Schedule execution is disabled. This plan does not call a provider.');
  } else if (!plan.due) {
    lines.push('Schedule is not due yet. This plan does not call a provider.');
  } else {
    lines.push('Schedule is due. Review and approve the run before executing it.');
  }
  return lines.join('\n') + '\n';
}
