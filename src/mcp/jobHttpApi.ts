import * as http from 'http';
import type { AddressInfo } from 'net';
import { AgentJobError, type AgentJobManager } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import { buildAgentObservabilitySnapshot, type EvaluationRunProvider } from '../core/observability';
import { renderObservabilityDashboardHtml } from '../analytics/observabilityHtml';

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
			if (!pathname.startsWith('/api/agent/jobs') && !isObservabilityRoute) {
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

			const match = pathname.match(/^\/api\/agent\/jobs\/([^/]+)(?:\/(approve|deny|cancel))?$/);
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
			if (action && req.method === 'POST') {
				if (action === 'approve') {
					sendJson(res, 200, manager.approveJob(id));
				} else if (action === 'deny') {
					sendJson(res, 200, manager.denyJob(id));
				} else {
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
	if (error instanceof HttpBadRequest || error instanceof SyntaxError) {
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
