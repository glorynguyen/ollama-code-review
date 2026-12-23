#!/usr/bin/env node

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import {
  createCiRemediation,
  getCiRemediationStatus,
  retryCiRemediation,
  parseLoopbackEndpoint,
  pollCiRemediationStatus,
  type CiRemediationCreateResponse,
  type CiRemediationPollReason,
  type CiRemediationStatusResponse,
} from './ciRemediation';

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('ollama-review-ci-remediate')
    .description('Create and track verified CI remediation jobs through a loopback agent HTTP server')
    .option('--sarif <path>', 'SARIF JSON file to remediate (required unless --retry-job is used)')
    .option('--retry-job <id>', 'Retry a failed CI remediation job instead of creating from SARIF')
    .option('--workspace <path>', 'Workspace root used by the agent host', process.cwd())
    .option('--endpoint <url>', 'Loopback agent HTTP endpoint', 'http://127.0.0.1:19840')
    .option('--max-jobs <n>', 'Maximum remediation jobs to create', positiveInteger, 5)
    .option('--include-notes', 'Include SARIF note results')
    .option('--no-wait', 'Create or retry jobs and print current status without polling')
    .option('--timeout <ms>', 'Overall polling timeout in milliseconds', positiveInteger, 300_000)
    .option('--poll-interval <ms>', 'Polling interval in milliseconds', positiveInteger, 1_000)
    .option('--json', 'Output a JSON status summary');
  program.parse(process.argv);
  const opts = program.opts();
  const token = process.env.OCR_MCP_TOKEN?.trim();
  if (!token) {
    throw new Error('OCR_MCP_TOKEN is required. Set it to the token configured for the loopback agent server.');
  }
  const endpoint = parseLoopbackEndpoint(opts.endpoint).toString();
  const workspaceRoot = path.resolve(opts.workspace);
  if (!fs.existsSync(workspaceRoot) || !fs.statSync(workspaceRoot).isDirectory()) {
    throw new Error(`Workspace must be an existing directory: ${workspaceRoot}`);
  }

  let created: CiRemediationCreateResponse;
  let retriedFrom: string | undefined;
  if (opts.retryJob) {
    if (opts.sarif) {
      throw new Error('--retry-job cannot be used with --sarif.');
    }
    const retryJob = await retryCiRemediation({
      endpoint,
      token,
      jobId: opts.retryJob,
      workspaceRoot,
      requestTimeoutMs: Math.min(opts.timeout, 30_000),
    });
    retriedFrom = retryJob.retryOf ?? opts.retryJob;
    created = { jobIds: [retryJob.id], jobs: [retryJob] };
  } else {
    if (!opts.sarif) {
      throw new Error('--sarif is required unless --retry-job is used.');
    }
    const sarifPath = path.resolve(opts.sarif);
    if (fs.statSync(sarifPath).size > 1024 * 1024) {
      throw new Error('SARIF file exceeds the 1 MB request limit.');
    }
    const sarifText = fs.readFileSync(sarifPath, 'utf8');
    let sarif: unknown;
    try {
      sarif = JSON.parse(sarifText) as unknown;
    } catch {
      throw new Error(`SARIF file must contain valid JSON: ${sarifPath}`);
    }
    created = await createCiRemediation({
      endpoint,
      token,
      sarif,
      workspaceRoot,
      maxJobs: opts.maxJobs,
      includeNotes: opts.includeNotes,
      requestTimeoutMs: Math.min(opts.timeout, 30_000),
    });
  }
  let status: CiRemediationStatusResponse;
  let reason: CiRemediationPollReason | 'no_wait';
  if (opts.noWait) {
    status = await getCiRemediationStatus({ endpoint, token, jobIds: created.jobIds });
    reason = 'no_wait';
  } else {
    const result = await pollCiRemediationStatus({
      endpoint,
      token,
      jobIds: created.jobIds,
      timeoutMs: opts.timeout,
      pollIntervalMs: opts.pollInterval,
      requestTimeoutMs: Math.min(opts.timeout, 30_000),
    });
    status = result.status;
    reason = result.reason;
  }

  if (opts.json) {
    process.stdout.write(JSON.stringify({
      jobIds: created.jobIds,
      ...(retriedFrom ? { retriedFrom } : {}),
      reason,
      skipped: created.skipped ?? [],
      omittedFindings: created.omittedFindings ?? 0,
      status: summarizeStatus(status),
    }, null, 2) + '\n');
  } else {
    if (retriedFrom) {
      process.stdout.write(`Retried from: ${retriedFrom}\n`);
    }
    process.stdout.write(`Job IDs: ${created.jobIds.length > 0 ? created.jobIds.join(', ') : 'none'}\n`);
    const skipped = created.skipped?.length ?? 0;
    const omitted = created.omittedFindings ?? 0;
    if (skipped > 0 || omitted > 0) {
      process.stdout.write(`Skipped findings: ${skipped} | Omitted by job limit: ${omitted}\n`);
    }
    process.stdout.write(`\n${status.summary}\n`);
    if (reason === 'approval_required') {
      process.stdout.write('\nApproval is required. Approve the jobs through MCP/HTTP and poll the status API again.\n');
    }
  }

  const complete = status.state === 'applied' || status.totalJobs === 0;
  if (!complete) {
    process.exitCode = 1;
  }
}

function summarizeStatus(status: CiRemediationStatusResponse): unknown {
  return {
    state: status.state,
    totalJobs: status.totalJobs,
    applied: status.applied,
    approvalRequired: status.approvalRequired,
    verificationPassed: status.verificationPassed,
    verificationFailed: status.verificationFailed,
    postApplyVerificationPassed: status.postApplyVerificationPassed,
    postApplyVerificationFailed: status.postApplyVerificationFailed,
    unsuccessful: status.unsuccessful,
    pending: status.pending,
    ...(status.feedback ? { feedback: status.feedback } : {}),
    summary: status.summary,
  };
}

function positiveInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive integer, received: ${value}`);
  }
  return parsed;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
