import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as childProcess from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { parseLoopbackEndpoint } from '../ciRemediation';

const cliPath = path.resolve(__dirname, '..', 'ciRemediationCli.js');

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

interface ScenarioResult {
  result: CliResult;
  createBody?: Record<string, unknown>;
  statusRequests: number;
  workspaceRoot: string;
}

function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(process.execPath, [cliPath, ...args], { env });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => child.kill(), 10_000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', status => {
      clearTimeout(timeout);
      resolve({ status, stdout, stderr });
    });
  });
}

type CliScenarioStatus = 'running' | 'approval_required' | 'applied' | 'failed';

function statusPayload(status: CliScenarioStatus): Record<string, unknown> {
  const applied = status === 'applied' ? 1 : 0;
  const approvalRequired = status === 'approval_required' ? 1 : 0;
  const pending = status === 'running' ? 1 : 0;
  const unsuccessful = status === 'failed' ? 1 : 0;
  const jobStatus = status === 'failed' ? 'post_apply_verification_failed' : status;
  return {
    state: status,
    totalJobs: 1,
    applied,
    approvalRequired,
    verificationPassed: 1,
    verificationFailed: 0,
    postApplyVerificationPassed: status === 'applied' ? 1 : 0,
    postApplyVerificationFailed: status === 'failed' ? 1 : 0,
    unsuccessful,
    pending,
    feedback: {
      findings: [{
        findingId: 'ci-test',
        jobIds: ['job-1'],
        attempts: 1,
        latestJobId: 'job-1',
        latestStatus: jobStatus,
        ...(status === 'failed' ? { failureStage: 'post_apply_verification' } : {}),
        recommendation: status === 'failed' ? 'manual_review' : 'none',
        recovered: false,
      }],
      totalFindings: 1,
      retryRecommended: 0,
      manualReview: status === 'failed' ? 1 : 0,
      failedFindings: status === 'failed' ? 1 : 0,
      recoveredFindings: 0,
      recoveryRate: 0,
    },
    jobs: [{
      id: 'job-1',
      finding: { id: 'ci-test', message: 'SQL injection', file: 'src/db.ts', line: 2 },
      status: jobStatus,
      verification: { ran: true, passed: true, summary: 'passed' },
      ...(status === 'applied' || status === 'failed'
        ? { postApplyVerification: { ran: true, passed: status === 'applied', summary: status === 'applied' ? 'passed' : 'failed' } }
        : {}),
      steps: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }],
    summary: `## CI Remediation\n\n**Status:** ${status}\n**Post-apply verification:** ${status === 'applied' ? '1 passed | 0 failed' : status === 'failed' ? '0 passed | 1 failed' : '0 passed | 0 failed'}`,
  };
}

async function runScenario(statuses: CliScenarioStatus[], json = false): Promise<ScenarioResult> {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-ci-remediation-'));
  const sarifPath = path.join(workspaceRoot, 'review.sarif');
  fs.writeFileSync(sarifPath, JSON.stringify({
    runs: [{ results: [{
      level: 'error',
      message: { text: 'SQL injection' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 2 } } }],
    }] }],
  }));
  let createBody: Record<string, unknown> | undefined;
  let statusRequests = 0;
  const server = http.createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { text += chunk; });
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.headers['x-ocr-mcp-token'] !== 'secret') {
        response.writeHead(401);
        response.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      if (request.url === '/api/agent/ci-remediation') {
        createBody = JSON.parse(text) as Record<string, unknown>;
        response.writeHead(202);
        response.end(JSON.stringify({ jobIds: ['job-1'], jobs: [], skipped: [], totalFindings: 1, omittedFindings: 0 }));
        return;
      }
      if (request.url === '/api/agent/ci-remediation/status') {
        const status = statuses[Math.min(statusRequests, statuses.length - 1)];
        statusRequests += 1;
        response.writeHead(200);
        response.end(JSON.stringify(statusPayload(status)));
        return;
      }
      response.writeHead(404);
      response.end(JSON.stringify({ error: 'Not found' }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    const result = await runCli([
      '--sarif', sarifPath,
      '--workspace', workspaceRoot,
      '--endpoint', `http://127.0.0.1:${address.port}`,
      '--poll-interval', '10',
      '--timeout', '1000',
      ...(json ? ['--json'] : []),
    ], { ...process.env, OCR_MCP_TOKEN: 'secret' });
    return { result, createBody, statusRequests, workspaceRoot };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  }
}

test('CI remediation CLI help works offline', () => {
  const result = childProcess.spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(result.stdout, /loopback agent HTTP/);
  assert.match(result.stdout, /--sarif/);
  assert.match(result.stdout, /--retry-job/);
});

test('CI remediation endpoint accepts only literal loopback HTTP', () => {
  assert.strictEqual(parseLoopbackEndpoint('http://127.0.0.1:19840').hostname, '127.0.0.1');
  for (const value of [
    'http://example.com',
    'https://127.0.0.1:19840',
    'http://127.0.0.1.evil.com',
    'http://localhost:19840',
    'http://127.0.0.1:19840/api',
  ]) {
    assert.throws(() => parseLoopbackEndpoint(value), /127\.0\.0\.1/);
  }
});

test('CLI adapter retries an existing job without SARIF', async () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-ci-retry-'));
  let retryBody: Record<string, unknown> | undefined;
  const server = http.createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { text += chunk; });
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.headers['x-ocr-mcp-token'] !== 'secret') {
        response.writeHead(401);
        response.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      if (request.url === '/api/agent/jobs/job-1/retry') {
        retryBody = JSON.parse(text) as Record<string, unknown>;
        response.writeHead(202);
        response.end(JSON.stringify({
          id: 'job-2',
          retryOf: 'job-1',
          attempt: 2,
          finding: { id: 'ci-test', message: 'SQL injection', file: 'src/db.ts', line: 2 },
          status: 'approval_required',
          steps: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }));
        return;
      }
      if (request.url === '/api/agent/ci-remediation/status') {
        const payload = statusPayload('approval_required');
        const jobs = payload.jobs as Array<Record<string, unknown>>;
        jobs[0].id = 'job-2';
        jobs[0].retryOf = 'job-1';
        jobs[0].attempt = 2;
        response.writeHead(200);
        response.end(JSON.stringify(payload));
        return;
      }
      response.writeHead(404);
      response.end(JSON.stringify({ error: 'Not found' }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    const result = await runCli([
      '--retry-job', 'job-1',
      '--workspace', workspaceRoot,
      '--endpoint', `http://127.0.0.1:${address.port}`,
      '--json',
    ], { ...process.env, OCR_MCP_TOKEN: 'secret' });
    assert.strictEqual(result.status, 1, result.stderr);
    assert.deepStrictEqual(retryBody, { candidateWorkspaceRoot: workspaceRoot });
    const output = JSON.parse(result.stdout) as {
      retriedFrom: string;
      jobIds: string[];
      status: { state: string };
    };
    assert.strictEqual(output.retriedFrom, 'job-1');
    assert.deepStrictEqual(output.jobIds, ['job-2']);
    assert.strictEqual(output.status.state, 'approval_required');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  }
});

test('CLI adapter polls until approval is required', async () => {
  const scenario = await runScenario(['running', 'approval_required']);
  assert.strictEqual(scenario.result.status, 1, scenario.result.stderr);
  assert.strictEqual(scenario.statusRequests, 2);
  assert.strictEqual(scenario.createBody?.candidateWorkspaceRoot, scenario.workspaceRoot);
  assert.match(scenario.result.stdout, /Job IDs: job-1/);
  assert.match(scenario.result.stdout, /## CI Remediation/);
  assert.match(scenario.result.stdout, /approval_required/);
  assert.strictEqual(scenario.result.stdout.includes('secret'), false);
  assert.strictEqual(scenario.result.stderr.includes('secret'), false);
});

test('CLI adapter exits successfully when remediation is applied', async () => {
  const scenario = await runScenario(['running', 'applied']);
  assert.strictEqual(scenario.result.status, 0, scenario.result.stderr);
  assert.strictEqual(scenario.statusRequests, 2);
  assert.match(scenario.result.stdout, /Status:\*\* applied/);
});

test('CLI adapter reports post-apply verification failure with exit code 1', async () => {
  const scenario = await runScenario(['running', 'failed'], true);
  assert.strictEqual(scenario.result.status, 1, scenario.result.stderr);
  assert.strictEqual(scenario.statusRequests, 2);
  const output = JSON.parse(scenario.result.stdout) as {
    status: {
      state: string;
      postApplyVerificationPassed: number;
      postApplyVerificationFailed: number;
      unsuccessful: number;
      feedback: {
        manualReview: number;
        retryRecommended: number;
        recoveryRate: number;
      };
      summary: string;
    };
  };
  assert.strictEqual(output.status.state, 'failed');
  assert.strictEqual(output.status.postApplyVerificationPassed, 0);
  assert.strictEqual(output.status.postApplyVerificationFailed, 1);
  assert.strictEqual(output.status.unsuccessful, 1);
  assert.strictEqual(output.status.feedback.manualReview, 1);
  assert.strictEqual(output.status.feedback.retryRecommended, 0);
  assert.strictEqual(output.status.feedback.recoveryRate, 0);
  assert.match(output.status.summary, /Post-apply verification:\*\* 0 passed \| 1 failed/);
});
