#!/usr/bin/env node

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { createBenchmarkHistory, parseBenchmarkHistory } from './benchmarkHistory';
import { formatBenchmarkSchedulePlan, parseBenchmarkSchedule, planBenchmarkSchedule } from './benchmarkSchedule';

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('ollama-review-benchmark-schedule')
    .description('Validate and preview an opt-in live benchmark schedule without calling a provider')
    .requiredOption('--schedule <path>', 'Benchmark schedule JSON file')
    .option('--history <path>', 'Override the benchmark history path')
    .option('--json', 'Output a machine-readable schedule plan');
  program.parse(process.argv);
  const opts = program.opts();

  const schedulePath = path.resolve(opts.schedule);
  const schedule = parseBenchmarkSchedule(fs.readFileSync(schedulePath, 'utf8'));
  const historyPath = opts.history
    ? path.resolve(opts.history)
    : path.resolve(path.dirname(schedulePath), schedule.historyPath);
  const history = fs.existsSync(historyPath)
    ? parseBenchmarkHistory(fs.readFileSync(historyPath, 'utf8'))
    : createBenchmarkHistory();
  const plan = planBenchmarkSchedule(schedule, history);

  if (opts.json) {
    process.stdout.write(JSON.stringify({ schedule, historyPath, plan }, null, 2) + '\n');
  } else {
    process.stdout.write(formatBenchmarkSchedulePlan(plan));
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
