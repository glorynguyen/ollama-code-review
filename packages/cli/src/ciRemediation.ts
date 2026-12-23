import * as http from 'http';
import type { AgentJob, AgentJobStatus } from '../../../src/core/agentJobs';
import type { CiRemediationSkippedResult } from '../../../src/core/ciRemediation';
import type { CiRemediationStatus } from '../../../src/core/ciRemediationStatus';

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_TIMEOUT_MS = 300_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_JOB_IDS = 20;

export interface CiRemediationCreateResponse {
  jobIds: string[];
  jobs?: AgentJob[];
  skipped?: CiRemediationSkippedResult[];
  totalFindings?: number;
  omittedFindings?: number;
}

export interface CiRemediationStatusResponse extends CiRemediationStatus {
  summary: string;
}

export interface CiRemediationHttpOptions {
  endpoint: string;
  token: string;
  requestTimeoutMs?: number;
}

export interface CreateCiRemediationOptions extends CiRemediationHttpOptions {
  sarif: unknown;
  workspaceRoot: string;
  maxJobs?: number;
  includeNotes?: boolean;
}

export interface RetryCiRemediationOptions extends CiRemediationHttpOptions {
  jobId: string;
  workspaceRoot: string;
}

export interface GetCiRemediationStatusOptions extends CiRemediationHttpOptions {
  jobIds: string[];
}

export interface PollCiRemediationOptions extends GetCiRemediationStatusOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export type CiRemediationPollReason = 'complete' | 'approval_required' | 'timeout';

export interface CiRemediationPollResult {
  status: CiRemediationStatusResponse;
  reason: CiRemediationPollReason;
}

export function parseLoopbackEndpoint(value: string): URL {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error('CI remediation endpoint must be a valid URL.');
  }
  if (
    endpoint.protocol !== 'http:' ||
    endpoint.hostname !== '127.0.0.1' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    (endpoint.pathname !== '' && endpoint.pathname !== '/')
  ) {
    throw new Error('CI remediation endpoint must use HTTP on 127.0.0.1, for example http://127.0.0.1:19840.');
  }
  return endpoint;
}

export async function createCiRemediation(options: CreateCiRemediationOptions): Promise<CiRemediationCreateResponse> {
  const endpoint = parseLoopbackEndpoint(options.endpoint);
  const response = await postJson(endpoint, '/api/agent/ci-remediation', {
    sarif: options.sarif,
    candidateWorkspaceRoot: options.workspaceRoot,
    ...(options.maxJobs !== undefined ? { maxJobs: options.maxJobs } : {}),
    ...(options.includeNotes !== undefined ? { includeNotes: options.includeNotes } : {}),
  }, options.token, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  return parseCreateResponse(response);
}

export async function retryCiRemediation(options: RetryCiRemediationOptions): Promise<AgentJob> {
  const endpoint = parseLoopbackEndpoint(options.endpoint);
  if (!options.jobId.trim()) {
    throw new Error('A non-empty retry job ID is required.');
  }
  const response = await postJson(endpoint, `/api/agent/jobs/${encodeURIComponent(options.jobId)}/retry`, {
    candidateWorkspaceRoot: options.workspaceRoot,
  }, options.token, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  return parseAgentJobResponse(response);
}

export async function getCiRemediationStatus(options: GetCiRemediationStatusOptions): Promise<CiRemediationStatusResponse> {
  const endpoint = parseLoopbackEndpoint(options.endpoint);
  const response = await postJson(endpoint, '/api/agent/ci-remediation/status', { jobIds: options.jobIds }, options.token, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  return parseStatusResponse(response);
}

export async function pollCiRemediationStatus(options: PollCiRemediationOptions): Promise<CiRemediationPollResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  validatePositiveNumber(timeoutMs, 'timeoutMs');
  validatePositiveNumber(pollIntervalMs, 'pollIntervalMs');
  const deadline = Date.now() + timeoutMs;
  const initialRequestTimeoutMs = Math.min(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, timeoutMs);
  let status = await getCiRemediationStatus({ ...options, requestTimeoutMs: initialRequestTimeoutMs });

  while (true) {
    if (status.jobs.length === 0 || status.jobs.every(job => isTerminalJobStatus(job.status))) {
      return { status, reason: 'complete' };
    }
    if (status.jobs.some(job => job.status === 'approval_required')) {
      return { status, reason: 'approval_required' };
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { status, reason: 'timeout' };
    }
    await delay(Math.min(pollIntervalMs, remainingMs));
    const requestTimeoutMs = Math.min(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, remainingMs);
    status = await getCiRemediationStatus({ ...options, requestTimeoutMs });
  }
}

export function isTerminalJobStatus(status: AgentJobStatus): boolean {
  return status !== 'queued' && status !== 'running' && status !== 'approval_required';
}

function parseCreateResponse(value: unknown): CiRemediationCreateResponse {
  if (!isRecord(value) || !Array.isArray(value.jobIds) || value.jobIds.length > MAX_JOB_IDS || value.jobIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('CI remediation creation response did not contain a valid jobIds array.');
  }
  return value as unknown as CiRemediationCreateResponse;
}

function parseAgentJobResponse(value: unknown): AgentJob {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim() || typeof value.status !== 'string' || !isRecord(value.finding)) {
    throw new Error('CI remediation retry response was invalid.');
  }
  return value as unknown as AgentJob;
}

function parseStatusResponse(value: unknown): CiRemediationStatusResponse {
  if (!isRecord(value) || typeof value.state !== 'string' || typeof value.summary !== 'string' || !Array.isArray(value.jobs)) {
    throw new Error('CI remediation status response was invalid.');
  }
  return value as unknown as CiRemediationStatusResponse;
}

async function postJson(endpoint: URL, requestPath: string, body: unknown, token: string, timeoutMs: number): Promise<unknown> {
  if (!token.trim()) {
    throw new Error('A non-empty CI remediation token is required.');
  }
  validatePositiveNumber(timeoutMs, 'requestTimeoutMs');
  const payload = JSON.stringify(body);
  return new Promise<unknown>((resolve, reject) => {
    const request = http.request({
      hostname: endpoint.hostname,
      port: endpoint.port || '80',
      path: requestPath,
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-OCR-MCP-Token': token,
      },
    }, response => {
      let text = '';
      let tooLarge = false;
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        text += chunk;
        if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) {
          tooLarge = true;
          request.destroy(new Error('CI remediation response is too large.'));
        }
      });
      response.on('error', reject);
      response.on('end', () => {
        if (tooLarge) {
          return;
        }
        let value: unknown;
        try {
          value = text.trim() ? JSON.parse(text) as unknown : undefined;
        } catch {
          reject(new Error('CI remediation server returned invalid JSON.'));
          return;
        }
        const statusCode = response.statusCode ?? 0;
        if (statusCode < 200 || statusCode >= 300) {
          const message = isRecord(value) && typeof value.error === 'string' ? value.error : `HTTP ${statusCode}`;
          reject(new Error(message));
          return;
        }
        resolve(value);
      });
    });
    request.on('error', reject);
    request.setTimeout(timeoutMs, () => request.destroy(new Error('CI remediation request timed out.')));
    request.end(payload);
  });
}

function validatePositiveNumber(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
