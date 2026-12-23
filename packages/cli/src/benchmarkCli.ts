#!/usr/bin/env node

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { buildConfig, type CliConfig } from './config';
import { PROVIDER_ID_LIST } from './providerMetadata';
import { parseFindings } from './findings';
import { liveBenchmarkCases } from './liveBenchmarkCases';
import {
  appendBenchmarkReport,
  createBenchmarkHistory,
  parseBenchmarkHistory,
  selectBenchmarkBaseline,
  type BenchmarkHistoryFile,
} from './benchmarkHistory';
import {
  compareLiveBenchmarkReports,
  createLiveBenchmarkReport,
  formatLiveBenchmarkReport,
  parseLiveBenchmarkReport,
  runLiveBenchmark,
} from './liveBenchmark';
import { buildPrompt, callAIProvider } from './review';

function resolvePromptVersion(config: CliConfig): string {
  if (!config.promptFile) { return 'default'; }
  if (!fs.existsSync(config.promptFile)) {
    throw new Error('Prompt file not found: ' + config.promptFile);
  }
  return createHash('sha256').update(fs.readFileSync(config.promptFile, 'utf8')).digest('hex');
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('ollama-review-benchmark')
    .description('Run an opt-in live review benchmark and compare it with a baseline')
    .requiredOption('--model <model>', 'Model to benchmark')
    .option('--provider <provider>', `Provider: ${PROVIDER_ID_LIST}`)
    .option('--ollama-endpoint <url>', 'Ollama API endpoint')
    .option('--openai-compatible-endpoint <url>', 'OpenAI-compatible API endpoint')
    .option('--openai-compatible-model <model>', 'Model for OpenAI-compatible endpoint')
    .option('--temperature <n>', 'Generation temperature', parseFloat)
    .option('--prompt-file <path>', 'Prompt template used for this benchmark version')
    .option('--baseline <path>', 'Previous benchmark report to compare against')
    .option('--update-baseline <path>', 'Write the current report as a new baseline')
    .option('--history <path>', 'Read benchmark history and select the latest matching baseline')
    .option('--update-history <path>', 'Append the current report to benchmark history')
    .option('--fail-on-regression', 'Exit non-zero when the baseline comparison finds regressions')
    .option('--json', 'Output a machine-readable JSON report');
  program.parse(process.argv);
  const opts = program.opts();

  if (opts.updateBaseline && opts.updateHistory) {
    throw new Error('--update-baseline and --update-history cannot be used together.');
  }
  if (opts.baseline && opts.history) {
    throw new Error('--baseline and --history cannot be used together.');
  }

  const config = buildConfig({
    provider: opts.provider as CliConfig['provider'] | undefined,
    model: opts.model,
    ollamaEndpoint: opts.ollamaEndpoint,
    openaiCompatibleEndpoint: opts.openaiCompatibleEndpoint,
    openaiCompatibleModel: opts.openaiCompatibleModel,
    temperature: opts.temperature,
    promptFile: opts.promptFile,
  });

  const promptVersion = resolvePromptVersion(config);
  const historyPath = opts.history ?? opts.updateHistory;
  const history: BenchmarkHistoryFile | undefined = historyPath
    ? fs.existsSync(historyPath)
      ? parseBenchmarkHistory(fs.readFileSync(historyPath, 'utf8'))
      : createBenchmarkHistory()
    : undefined;
  const baseline = opts.baseline
    ? parseLiveBenchmarkReport(fs.readFileSync(opts.baseline, 'utf8'))
    : history
      ? selectBenchmarkBaseline(history, { model: config.model, provider: config.provider, promptVersion })
      : undefined;
  if (opts.failOnRegression && !baseline) {
    throw new Error('--fail-on-regression requires --baseline or a matching history baseline.');
  }

  const reviews = await runLiveBenchmark(liveBenchmarkCases, async benchmarkCase => {
    const startedAt = Date.now();
    const prompt = buildPrompt(benchmarkCase.diff, config);
    const raw = await callAIProvider(prompt, config);
    return {
      findings: parseFindings(raw, benchmarkCase.diff),
      durationMs: Date.now() - startedAt,
    };
  });
  const report = createLiveBenchmarkReport(liveBenchmarkCases, reviews, {
    model: config.model,
    provider: config.provider,
    promptVersion,
  });
  const comparison = baseline ? compareLiveBenchmarkReports(report, baseline) : undefined;
  const hasErrors = report.summary.cases.some(result => Boolean(result.error));

  if (opts.json) {
    process.stdout.write(JSON.stringify({ report, comparison: comparison ?? null }, null, 2) + '\n');
  } else {
    process.stdout.write(formatLiveBenchmarkReport(report, comparison));
  }

  if (opts.updateBaseline) {
    if (hasErrors) {
      throw new Error('Cannot update the baseline while benchmark cases have errors.');
    }
    const baselinePath = path.resolve(opts.updateBaseline);
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (opts.updateHistory) {
    if (hasErrors) {
      throw new Error('Cannot update benchmark history while benchmark cases have errors.');
    }
    const updatedHistory = appendBenchmarkReport(history ?? createBenchmarkHistory(), report);
    const updatedHistoryPath = path.resolve(opts.updateHistory);
    fs.mkdirSync(path.dirname(updatedHistoryPath), { recursive: true });
    fs.writeFileSync(updatedHistoryPath, JSON.stringify(updatedHistory, null, 2) + '\n', 'utf8');
  }

  if (hasErrors || (opts.failOnRegression && comparison && comparison.regressions.length > 0)) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
