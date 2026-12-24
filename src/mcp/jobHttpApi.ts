import * as http from 'http';
import type { AddressInfo } from 'net';
import { AgentJobError, type AgentJobManager } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import {
	createCiRemediationJobs,
	getCiRemediationStatus,
	MAX_CI_REMEDIATION_JOBS,
} from '../agent/ciRemediation';
import { CiRemediationInputError } from '../core/ciRemediation';
import { formatCiRemediationSummary } from '../core/ciRemediationStatus';
import { buildAgentObservabilitySnapshot, type EvaluationRunProvider } from '../core/observability';
import { renderObservabilityDashboardHtml } from '../analytics/observabilityHtml';
import { getRegressionTriagePlan, RegressionTriageInputError, type RegressionTriageOptions } from '../agent/regressionTriage';
import {
	formatRegressionTriageSummary,
	REGRESSION_TRIAGE_MAX_JOBS,
	type RegressionTriageTrend,
} from '../core/regressionTriage';

export interface AgentJobHttpServerOptions {
	getAuthToken(): string | Promise<string>;
	resolveCandidateWorkspaceRoot(candidateWorkspaceRoot: string): Promise<string>;
	getEvaluationRuns?: EvaluationRunProvider;
}

export interface AgentJobHttpServerInstance {
	start(port?: number): Promise<void>;
	stop(): Promise<void>;
	isRunning(): boolean;
	readonly port: number;
}

interface CreateJobRequest {
	finding: AgentLoopFinding;
	candidateWorkspaceRoot: string;
}

interface CreateCiRemediationRequest {
	sarif: unknown;
	candidateWorkspaceRoot: string;
	maxJobs?: number;
	includeNotes?: boolean;
}

class HttpBadRequest extends Error {}

const MAX_BODY_BYTES = 1024 * 1024;

export function createAgentJobHttpServer(
	manager: AgentJobManager,
	options: AgentJobHttpServerOptions,
): AgentJobHttpServerInstance {
	let server: http.Server | undefined;
	let running = false;
	let port = 0;

	async function isAuthorized(req: http.IncomingMessage): Promise<boolean> {
		const expectedToken = await options.getAuthToken();
		if (!expectedToken) {
			return false;
		}
		const providedToken = req.headers['x-ocr-mcp-token'];
		const authorization = req.headers.authorization;
		return providedToken === expectedToken || authorization === `Bearer ${expectedToken}`;
	}

	async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
		try {
			const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
			const isObservabilityRoute = pathname === '/api/agent/observability' || pathname === '/api/agent/observability/dashboard';
			const isCiRemediationRoute = pathname === '/api/agent/ci-remediation';
			const isCiRemediationStatusRoute = pathname === '/api/agent/ci-remediation/status';
			const isRegressionTriageRoute = pathname === '/api/agent/regression-triage';
			const isTestFirstRoute = pathname === '/api/agent/test-first';
			if (!pathname.startsWith('/api/agent/jobs') && !isObservabilityRoute && !isCiRemediationRoute && !isCiRemediationStatusRoute && !isRegressionTriageRoute && !isTestFirstRoute) {
				sendJson(res, 404, { error: 'Not found' });
				return;
			}
			if (!await isAuthorized(req)) {
				sendJson(res, 401, { error: 'Unauthorized' });
				return;
			}

			if (isObservabilityRoute) {
				if (req.method !== 'GET') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const evaluationRuns = await options.getEvaluationRuns?.() ?? [];
				const snapshot = buildAgentObservabilitySnapshot(manager.listJobs(), evaluationRuns);
				if (pathname === '/api/agent/observability/dashboard') {
					res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
					res.end(renderObservabilityDashboardHtml(snapshot));
				} else {
					sendJson(res, 200, snapshot);
				}
				return;
			}

			if (isTestFirstRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseCreateJobRequest(await readJsonBody(req));
				const candidateWorkspaceRoot = await options.resolveCandidateWorkspaceRoot(request.candidateWorkspaceRoot);
				if (!candidateWorkspaceRoot.trim()) {
					throw new HttpBadRequest('Resolved candidate workspace root is empty.');
				}
				const job = manager.createTestFirstJob(request.finding, { candidateWorkspaceRoot });
				sendJson(res, 202, job);
				return;
			}

			if (isRegressionTriageRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRegressionTriageRequest(await readJsonBody(req));
				const plan = getRegressionTriagePlan(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRegressionTriageSummary(plan) });
				return;
			}

			if (isCiRemediationStatusRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const jobIds = parseCiRemediationStatusRequest(await readJsonBody(req));
				const status = getCiRemediationStatus(manager, jobIds);
				sendJson(res, 200, { ...status, summary: formatCiRemediationSummary(status) });
				return;
			}

			if (isCiRemediationRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseCreateCiRemediationRequest(await readJsonBody(req));
				const candidateWorkspaceRoot = await options.resolveCandidateWorkspaceRoot(request.candidateWorkspaceRoot);
				if (!candidateWorkspaceRoot.trim()) {
					throw new HttpBadRequest('Resolved candidate workspace root is empty.');
				}
				const result = createCiRemediationJobs(manager, request.sarif, { candidateWorkspaceRoot }, {
					maxJobs: request.maxJobs,
					includeNotes: request.includeNotes,
				});
				sendJson(res, 202, result);
				return;
			}

			if (pathname === '/api/agent/jobs') {
				if (req.method === 'GET') {
					sendJson(res, 200, manager.listJobs());
					return;
				}
				if (req.method === 'POST') {
					const request = parseCreateJobRequest(await readJsonBody(req));
					const candidateWorkspaceRoot = await options.resolveCandidateWorkspaceRoot(request.candidateWorkspaceRoot);
					if (!candidateWorkspaceRoot.trim()) {
						throw new HttpBadRequest('Resolved candidate workspace root is empty.');
					}
					const job = manager.createJob(request.finding, { candidateWorkspaceRoot });
					sendJson(res, 202, job);
					return;
				}
				sendJson(res, 405, { error: 'Method not allowed' });
				return;
			}

			const match = pathname.match(/^\/api\/agent\/jobs\/([^/]+)(?:\/(approve|deny|cancel|retry))?$/);
			if (!match) {
				sendJson(res, 404, { error: 'Not found' });
				return;
			}
			const id = decodeURIComponent(match[1]);
			const action = match[2];
			if (!action && req.method === 'GET') {
				sendJson(res, 200, manager.getJob(id));
				return;
			}
			if (action === 'retry' && req.method === 'POST') {
				const request = parseRetryJobRequest(await readJsonBody(req));
				const candidateWorkspaceRoot = await options.resolveCandidateWorkspaceRoot(request.candidateWorkspaceRoot);
				if (!candidateWorkspaceRoot.trim()) {
					throw new HttpBadRequest('Resolved candidate workspace root is empty.');
				}
				sendJson(res, 202, manager.retryJob(id, { candidateWorkspaceRoot }));
				return;
			}
			if (action && req.method === 'POST') {
				if (action === 'approve') {
					sendJson(res, 200, manager.approveJob(id));
				} else if (action === 'deny') {
					sendJson(res, 200, manager.denyJob(id));
				} else if (action === 'cancel') {
					sendJson(res, 200, manager.cancelJob(id));
				}
				return;
			}
			sendJson(res, 405, { error: 'Method not allowed' });
		} catch (error) {
			const status = errorStatus(error);
			if (!res.headersSent) {
				sendJson(res, status, { error: errorMessage(error) });
			} else {
				res.end();
			}
		}
	}

	async function start(requestedPort = 0): Promise<void> {
		if (running) {
			return;
		}
		const httpServer = http.createServer((req, res) => {
			void handleRequest(req, res);
		});
		server = httpServer;
		await new Promise<void>((resolve, reject) => {
			const onError = (error: Error): void => {
				cleanup();
				if (server === httpServer) {
					server = undefined;
				}
				reject(error);
			};
			const onListening = (): void => {
				cleanup();
				const address = httpServer.address();
				port = typeof address === 'object' && address ? (address as AddressInfo).port : requestedPort;
				running = true;
				resolve();
			};
			const cleanup = (): void => {
				httpServer.off('error', onError);
				httpServer.off('listening', onListening);
			};
			httpServer.once('error', onError);
			httpServer.once('listening', onListening);
			httpServer.listen(requestedPort, '127.0.0.1');
		});
	}

	async function stop(): Promise<void> {
		if (!server || !running) {
			return;
		}
		const currentServer = server;
		server = undefined;
		running = false;
		port = 0;
		await new Promise<void>((resolve, reject) => {
			currentServer.close(error => {
				if (error) {
					reject(error);
				} else {
					resolve();
				}
			});
		});
	}

	return {
		get port() {
			return port;
		},
		start,
		stop,
		isRunning: () => running,
	};
}

function parseCreateJobRequest(value: unknown): CreateJobRequest {
	if (!value || typeof value !== 'object') {
		throw new HttpBadRequest('Request body must be a JSON object.');
	}
	const body = value as Record<string, unknown>;
	const finding = parseFinding(body.finding);
	const candidateWorkspaceRoot = body.candidateWorkspaceRoot ?? body.candidate_workspace_root;
	if (typeof candidateWorkspaceRoot !== 'string' || !candidateWorkspaceRoot.trim()) {
		throw new HttpBadRequest('candidateWorkspaceRoot is required.');
	}
	return { finding, candidateWorkspaceRoot };
}

function parseRetryJobRequest(value: unknown): { candidateWorkspaceRoot: string } {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest('Request body must be a JSON object.');
	}
	const body = value as Record<string, unknown>;
	const candidateWorkspaceRoot = body.candidateWorkspaceRoot ?? body.candidate_workspace_root;
	if (typeof candidateWorkspaceRoot !== 'string' || !candidateWorkspaceRoot.trim()) {
		throw new HttpBadRequest('candidateWorkspaceRoot is required.');
	}
	return { candidateWorkspaceRoot };
}

function parseRegressionTriageRequest(value: unknown): RegressionTriageOptions {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest('Request body must be a JSON object.');
	}
	const body = value as Record<string, unknown>;
	const rawJobIds = body.jobIds ?? body.job_ids;
	let jobIds: string[] | undefined;
	if (rawJobIds !== undefined) {
		if (!Array.isArray(rawJobIds) || rawJobIds.length > REGRESSION_TRIAGE_MAX_JOBS
			|| rawJobIds.some(id => typeof id !== 'string' || !id.trim())) {
			throw new HttpBadRequest(`jobIds must be an array of at most ${REGRESSION_TRIAGE_MAX_JOBS} non-empty job IDs.`);
		}
		if (new Set(rawJobIds).size !== rawJobIds.length) {
			throw new HttpBadRequest('jobIds must be unique.');
		}
		jobIds = rawJobIds as string[];
	}
	const rawTrend = body.trend ?? body.trend_alert;
	return {
		...(jobIds !== undefined ? { jobIds } : {}),
		...(rawTrend !== undefined ? { trend: parseRegressionTriageTrend(rawTrend) } : {}),
	};
}

function parseRegressionTriageTrend(value: unknown): RegressionTriageTrend {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest('trend must be a JSON object.');
	}
	const trend = value as Record<string, unknown>;
	if (typeof trend.repo !== 'string' || !trend.repo.trim() || typeof trend.branch !== 'string' || !trend.branch.trim()) {
		throw new HttpBadRequest('trend.repo and trend.branch are required.');
	}
	const currentScore = parseFiniteNumber(trend.currentScore, 'trend.currentScore');
	const baselineAverage = parseFiniteNumber(trend.baselineAverage, 'trend.baselineAverage');
	const dropPercent = parseFiniteNumber(trend.dropPercent, 'trend.dropPercent');
	const thresholdPercent = trend.thresholdPercent === undefined ? undefined : parseFiniteNumber(trend.thresholdPercent, 'trend.thresholdPercent');
	if (thresholdPercent !== undefined && thresholdPercent < 0) {
		throw new HttpBadRequest('trend.thresholdPercent must be non-negative.');
	}
	const windowDays = trend.windowDays === undefined ? undefined : parseFiniteNumber(trend.windowDays, 'trend.windowDays');
	if (windowDays !== undefined && windowDays <= 0) {
		throw new HttpBadRequest('trend.windowDays must be positive.');
	}
	const sampleSize = trend.sampleSize === undefined ? undefined : parseFiniteNumber(trend.sampleSize, 'trend.sampleSize');
	if (sampleSize !== undefined && (!Number.isInteger(sampleSize) || sampleSize <= 0)) {
		throw new HttpBadRequest('trend.sampleSize must be a positive integer.');
	}
	return {
		repo: trend.repo,
		branch: trend.branch,
		currentScore,
		baselineAverage,
		dropPercent,
		...(thresholdPercent !== undefined ? { thresholdPercent } : {}),
		...(windowDays !== undefined ? { windowDays } : {}),
		...(sampleSize !== undefined ? { sampleSize } : {}),
	};
}

function parseFiniteNumber(value: unknown, field: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new HttpBadRequest(`${field} must be a finite number.`);
	}
	return value;
}

function parseCiRemediationStatusRequest(value: unknown): string[] {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest('Request body must be a JSON object.');
	}
	const body = value as Record<string, unknown>;
	const jobIds = body.jobIds ?? body.job_ids;
	if (!Array.isArray(jobIds) || jobIds.length > MAX_CI_REMEDIATION_JOBS || jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new HttpBadRequest(`jobIds must be an array of at most ${MAX_CI_REMEDIATION_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new HttpBadRequest('jobIds must be unique.');
	}
	return jobIds as string[];
}

function parseCreateCiRemediationRequest(value: unknown): CreateCiRemediationRequest {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest('Request body must be a JSON object.');
	}
	const body = value as Record<string, unknown>;
	if (!('sarif' in body)) {
		throw new HttpBadRequest('sarif is required.');
	}
	const candidateWorkspaceRoot = body.candidateWorkspaceRoot ?? body.candidate_workspace_root;
	if (typeof candidateWorkspaceRoot !== 'string' || !candidateWorkspaceRoot.trim()) {
		throw new HttpBadRequest('candidateWorkspaceRoot is required.');
	}
	const maxJobs = body.maxJobs ?? body.max_jobs;
	if (maxJobs !== undefined && (typeof maxJobs !== 'number' || !Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > MAX_CI_REMEDIATION_JOBS)) {
		throw new HttpBadRequest(`maxJobs must be an integer between 1 and ${MAX_CI_REMEDIATION_JOBS}.`);
	}
	const includeNotes = body.includeNotes ?? body.include_notes;
	if (includeNotes !== undefined && typeof includeNotes !== 'boolean') {
		throw new HttpBadRequest('includeNotes must be a boolean.');
	}
	return {
		sarif: body.sarif,
		candidateWorkspaceRoot,
		...(maxJobs !== undefined ? { maxJobs } : {}),
		...(includeNotes !== undefined ? { includeNotes } : {}),
	};
}

function parseFinding(value: unknown): AgentLoopFinding {
	if (!value || typeof value !== 'object') {
		throw new HttpBadRequest('finding is required.');
	}
	const finding = value as Record<string, unknown>;
	if (typeof finding.id !== 'string' || !finding.id || typeof finding.message !== 'string' || !finding.message) {
		throw new HttpBadRequest('finding.id and finding.message are required.');
	}
	if (finding.file !== undefined && typeof finding.file !== 'string') {
		throw new HttpBadRequest('finding.file must be a string.');
	}
	if (finding.line !== undefined && (typeof finding.line !== 'number' || !Number.isInteger(finding.line))) {
		throw new HttpBadRequest('finding.line must be an integer.');
	}
	return {
		id: finding.id,
		message: finding.message,
		...(finding.file !== undefined ? { file: finding.file } : {}),
		...(finding.line !== undefined ? { line: finding.line } : {}),
	};
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		let body = '';
		let size = 0;
		let tooLarge = false;
		req.setEncoding('utf8');
		req.on('data', (chunk: string) => {
			size += Buffer.byteLength(chunk, 'utf8');
			if (size > MAX_BODY_BYTES) {
				tooLarge = true;
				return;
			}
			body += chunk;
		});
		req.on('end', () => {
			if (tooLarge) {
				reject(new HttpBadRequest('Request body is too large.'));
				return;
			}
			try {
				resolve(JSON.parse(body) as unknown);
			} catch (error) {
				reject(error);
			}
		});
		req.on('error', reject);
	});
}

function errorStatus(error: unknown): number {
	if (error instanceof AgentJobError) {
		if (error.code === 'NOT_FOUND') {
			return 404;
		}
		return 409;
	}
	if (error instanceof HttpBadRequest || error instanceof CiRemediationInputError || error instanceof RegressionTriageInputError || error instanceof SyntaxError) {
		return 400;
	}
	return 500;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
	res.end(JSON.stringify(body ?? null));
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
