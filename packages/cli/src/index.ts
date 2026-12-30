#!/usr/bin/env node
/**
 * F-010: CI/CD Integration
 * Ollama Code Review CLI - headless code review for CI/CD pipelines.
 *
 * Usage:
 *   ollama-review [options] [diff-source]
 *
 * Diff sources (in order of precedence):
 *   1. --diff-file <path>    read diff from a file
 *   2. Piped stdin           cat changes.diff | ollama-review
 *   3. --diff-base <ref>     compute diff: git diff <ref>...HEAD
 *   4. Default: git diff HEAD (staged + unstaged)
 */

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import * as childProcess from 'child_process';
import { buildConfig, CliConfig } from './config';
import { PROVIDER_ID_LIST } from './providerMetadata';
import { compactDiff, describeDiffBudget } from './diffBudget';
import { buildPrompt, callAIProvider } from './review';
import { formatOutput, shouldFailFindings, toSeverityCounts } from './output';
import { parseFindings } from './findings';
import { createBaseline, filterNewFindings, parseBaseline } from './baseline';
import { getPrContextFromEnv, parsePrUrl, postPrComment, formatPrComment } from './github';

const VERSION = readCliVersion();

function readCliVersion(): string {
  try {
    const packagePath = path.join(__dirname, '..', 'package.json');
    const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as { version?: string };
    return packageJson.version ?? '1.1.0';
  } catch {
    return '1.1.0';
  }
}

async function main(): Promise<void> {
  const program = new Command();

  program
    .name('ollama-review')
    .description('AI-powered code review for CI/CD pipelines')
    .version(VERSION)
    .option('--provider <provider>', `AI provider: ${PROVIDER_ID_LIST}`, 'ollama')
    .option('--model <model>', 'Model name (provider-specific)')
    .option('--ollama-endpoint <url>', 'Ollama API endpoint', 'http://localhost:11434/api/generate')
    .option('--openai-compatible-endpoint <url>', 'OpenAI-compatible API endpoint')
    .option('--openai-compatible-model <model>', 'Model for OpenAI-compatible endpoint')
    .option('--temperature <n>', 'Generation temperature (0-1)', parseFloat, 0)
    .option('--profile <profile>', 'Review profile: general|security|performance|accessibility|educational|strict|owasp-top10|pci-dss|gdpr|hipaa|soc2|nist-csf', 'general')
    .option('--prompt-file <path>', 'Path to a custom prompt template file')
    .option('--max-diff-length <n>', 'Max diff characters to send (default 50000)', parseInt, 50000)
    .option('--diff-file <path>', 'Read diff from a file instead of git')
    .option('--diff-base <ref>', 'Compute diff: git diff <ref>...HEAD (e.g. origin/main)')
    .option('--fail-on-severity <level>', 'Exit with code 1 if findings at this severity: critical|high|medium|low|none', 'none')
    .option('--output-format <format>', 'Output format: text|json|markdown|sarif|github|gitlab|handoff', 'text')
    .option('--output-file <path>', 'Write formatted output to a file instead of stdout')
    .option('--verify-command <command>', 'Verification command to include in agent handoff output')
    .option('--baseline <path>', 'Baseline file with known findings; used with --fail-on-new')
    .option('--update-baseline <path>', 'Write current findings to a baseline file and exit successfully')
    .option('--fail-on-new', 'Only fail when findings are not present in the baseline')
    .option('--post-to-github', 'Post review as a GitHub PR comment (requires GITHUB_TOKEN)')
    .option('--github-pr-url <url>', 'GitHub PR URL to post comment to (overrides env auto-detection)')
    .option('--verbose', 'Enable verbose logging')
    .parse(process.argv);

  const opts = program.opts();

  const config: CliConfig = buildConfig({
    provider: opts.provider,
    model: opts.model,
    ollamaEndpoint: opts.ollamaEndpoint,
    openaiCompatibleEndpoint: opts.openaiCompatibleEndpoint,
    openaiCompatibleModel: opts.openaiCompatibleModel,
    temperature: opts.temperature,
    profile: opts.profile,
    promptFile: opts.promptFile,
    maxDiffLength: opts.maxDiffLength,
    failOnSeverity: opts.failOnSeverity,
    outputFormat: opts.outputFormat,
    outputFile: opts.outputFile,
    baselinePath: opts.baseline,
    updateBaselinePath: opts.updateBaseline,
    failOnNew: !!opts.failOnNew,
    postToGitHub: !!opts.postToGitHub,
    githubToken: opts.githubToken,
    verbose: !!opts.verbose,
  });

  let diff = '';
  let diffSummary = '';

  if (opts.diffFile) {
    if (!fs.existsSync(opts.diffFile)) {
      console.error(`Error: diff file not found: ${opts.diffFile}`);
      process.exit(1);
    }
    diff = fs.readFileSync(opts.diffFile, 'utf8');
    diffSummary = `from file ${opts.diffFile}`;
  } else if (!process.stdin.isTTY) {
    diff = fs.readFileSync(0, 'utf8');
    diffSummary = 'from stdin';
  } else if (opts.diffBase) {
    diff = runGitCommand(['diff', `${opts.diffBase}...HEAD`]);
    diffSummary = `git diff ${opts.diffBase}...HEAD`;
  } else {
    diff = runGitCommand(['diff', 'HEAD']);
    if (!diff.trim()) {
      diff = runGitCommand(['diff', '--cached']);
    }
    diffSummary = 'git diff HEAD';
  }

  if (!diff.trim()) {
    console.log('No changes found to review.');
    process.exit(0);
  }

  const budget = compactDiff(diff, config.maxDiffLength);
  const budgetNote = describeDiffBudget(budget);
  if (budgetNote) {
    console.error(budgetNote);
  }
  if (!budget.reviewable) {
    console.log('No reviewable changes found after diff budget filtering.');
    process.exit(0);
  }
  diff = budget.diff;

  if (config.verbose) {
    console.error(`[verbose] Provider: ${config.provider}, Model: ${config.model}, Profile: ${config.profile}`);
    console.error(`[verbose] Diff length: ${diff.length} chars`);
  }

  const prompt = buildPrompt(diff, config);
  let reviewText: string;
  try {
    reviewText = await callAIProvider(prompt, config);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error calling AI provider: ${message}`);
    process.exit(2);
  }

  if (!reviewText?.trim()) {
    console.error('Error: AI provider returned an empty review.');
    process.exit(2);
  }

  const findings = parseFindings(reviewText, diff);
  let effectiveFindings = findings;
  let baselineLoaded = false;

  if (config.baselinePath) {
    if (!fs.existsSync(config.baselinePath)) {
      console.error(`Error: baseline file not found: ${config.baselinePath}`);
      process.exit(2);
    }
    try {
      const baseline = parseBaseline(fs.readFileSync(config.baselinePath, 'utf8'));
      const filtered = filterNewFindings(findings, baseline);
      effectiveFindings = config.failOnNew ? filtered.newFindings : findings;
      baselineLoaded = true;
      if (config.verbose) {
        console.error(`[verbose] Baseline: ${filtered.knownFindings.length} known, ${filtered.newFindings.length} new`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Error: could not read baseline: ${message}`);
      process.exit(2);
    }
  } else if (config.failOnNew && findings.length > 0) {
    console.error('Warning: --fail-on-new was set without --baseline; all findings are treated as new.');
  }

  const counts = toSeverityCounts(effectiveFindings);
  const output = formatOutput({
    reviewText,
    findings: effectiveFindings,
    config,
    diffSummary,
    diff,
    workspaceRoot: process.cwd(),
    verificationCommands: opts.verifyCommand ? [opts.verifyCommand] : undefined,
  });

  if (config.outputFile) {
    fs.mkdirSync(path.dirname(path.resolve(config.outputFile)), { recursive: true });
    fs.writeFileSync(config.outputFile, output + '\n', 'utf8');
    console.error(`[info] Wrote output to ${config.outputFile}`);
  } else {
    process.stdout.write(output + '\n');
  }

  if (config.updateBaselinePath) {
    const baseline = createBaseline(findings);
    fs.mkdirSync(path.dirname(path.resolve(config.updateBaselinePath)), { recursive: true });
    fs.writeFileSync(config.updateBaselinePath, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
    console.error(`[info] Wrote ${findings.length} finding(s) to baseline ${config.updateBaselinePath}`);
    process.exit(0);
  }

  if (config.postToGitHub) {
    let prCtx = getPrContextFromEnv();
    if (opts.githubPrUrl) {
      prCtx = parsePrUrl(opts.githubPrUrl, config.githubToken);
    }

    if (!prCtx) {
      console.error(
        'Warning: --post-to-github specified but could not determine PR context.\n' +
          'Set GITHUB_TOKEN and ensure GITHUB_REPOSITORY + GITHUB_REF are set (GitHub Actions), or use --github-pr-url.',
      );
    } else {
      const commentBody = formatPrComment(
        reviewText,
        config.provider,
        config.model,
        config.profile,
        counts,
      );
      try {
        const commentUrl = await postPrComment(prCtx, commentBody);
        console.error(`[info] Review posted to GitHub PR: ${commentUrl}`);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Warning: Failed to post GitHub comment: ${message}`);
      }
    }
  }

  const findingsToGate = config.failOnNew && baselineLoaded ? effectiveFindings : findings;
  if (shouldFailFindings(findingsToGate, config.failOnSeverity)) {
    const threshold = config.failOnSeverity;
    console.error(
      `\n[FAIL] Review found findings at or above the "${threshold}" threshold.\n` +
        `  Critical: ${counts.critical}, High: ${counts.high}, Medium: ${counts.medium}, Low: ${counts.low}`,
    );
    process.exit(1);
  }

  process.exit(0);
}

function runGitCommand(args: string[]): string {
  try {
    return childProcess.execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'stdout' in err) {
      return String((err as { stdout?: unknown }).stdout ?? '');
    }
    return '';
  }
}

main().catch(err => {
  console.error('Unexpected error:', err);
  process.exit(2);
});
