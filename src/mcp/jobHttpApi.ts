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
import { getRemediationWorkflowOrchestration, RemediationWorkflowInputError, type RemediationWorkflowOptions } from '../agent/remediationWorkflowOrchestrator';
import { getRemediationOutcomeLearning, RemediationOutcomeLearnerInputError, type RemediationOutcomeLearnerOptions } from '../agent/remediationOutcomeLearner';
import { getSafetyGovernance, SafetyGovernorInputError, type SafetyGovernorOptions } from '../agent/safetyGovernor';
import { getEvidenceGraph, EvidenceGraphInputError, type EvidenceGraphOptions } from '../agent/evidenceGraph';
import { getDecisionAudit, type DecisionAuditOptions } from '../agent/decisionAudit';
import { getRemediationPlaybook, RemediationPlaybookInputError, type RemediationPlaybookOptions } from '../agent/remediationPlaybook';
import { getRemediationRiskScore, type RemediationRiskScoreOptions } from '../agent/remediationRiskScore';
import { getRemediationPortfolio, type RemediationPortfolioOptions } from '../agent/remediationPortfolioPlanner';
import { formatDecisionAuditSummary } from '../core/decisionAudit';
import { formatRemediationPlaybookSummary, REMEDIATION_PLAYBOOK_MAX_JOBS } from '../core/remediationPlaybook';
import { formatRemediationRiskSummary } from '../core/remediationRiskScore';
import { formatRemediationPortfolioSummary } from '../core/remediationPortfolioPlanner';
import { formatEvidenceGraphSummary, EVIDENCE_GRAPH_MAX_KNOWLEDGE, EVIDENCE_GRAPH_MAX_ROLLOUTS, type EvidenceKnowledgeSignal, type EvidenceRolloutSignal } from '../core/evidenceGraph';
import { formatSafetyGovernorSummary, SAFETY_GOVERNOR_MAX_ACTIONS, SAFETY_GOVERNOR_MAX_DEPENDENCIES, type SafetyActionRequest } from '../core/safetyGovernor';
import { formatRemediationWorkflowOrchestrationSummary, REMEDIATION_WORKFLOW_MAX_JOBS } from '../core/remediationWorkflowOrchestrator';
import { formatRemediationOutcomeLearningSummary, REMEDIATION_OUTCOME_MAX_JOBS } from '../core/remediationOutcomeLearner';
import {
	buildReviewOutcomeKnowledgeLoop,
	formatReviewOutcomeKnowledgeLoopSummary,
	REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS,
	REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES,
	type ReviewOutcomeKnowledgeLoopInput,
	type ReviewOutcomeKnowledgeSignal,
} from '../core/reviewOutcomeKnowledgeLoop';
import {
	formatRegressionTriageSummary,
	REGRESSION_TRIAGE_MAX_JOBS,
	type RegressionTriageTrend,
} from '../core/regressionTriage';
import {
	buildReviewFeedbackOptimization,
	formatReviewFeedbackOptimizationSummary,
	REVIEW_FEEDBACK_MAX_BENCHMARKS,
	type ReviewBenchmarkSignal,
	type ReviewCiFeedbackSignal,
	type ReviewFeedbackOptimizationInput,
	type ReviewLifecycleSignal,
} from '../core/reviewFeedbackOptimizer';
import {
	buildReviewChangeSimulation,
	formatReviewChangeSimulationSummary,
	REVIEW_CHANGE_SIMULATOR_ID_PATTERN,
	REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES,
	type ReviewChangeCandidate,
	type ReviewChangeSignal,
	type ReviewChangeSimulatorInput,
} from '../core/reviewChangeSimulator';
import {
	buildReviewRolloutPlan,
	formatReviewRolloutSummary,
	REVIEW_ROLLOUT_MAX_CANARY_PERCENT,
	REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES,
	REVIEW_ROLLOUT_MAX_RUNS,
	REVIEW_ROLLOUT_MAX_SAMPLE_SIZE,
	REVIEW_ROLLOUT_MIN_CANARY_PERCENT,
	REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES,
	REVIEW_ROLLOUT_MIN_RUNS,
	REVIEW_ROLLOUT_MIN_SAMPLE_SIZE,
	type ReviewRolloutOptions,
	type ReviewRolloutPlannerInput,
} from '../core/reviewRolloutPlanner';
import {
	buildReviewRolloutEvaluation,
	formatReviewRolloutEvaluationSummary,
	type ReviewRolloutEvaluatorInput,
	type ReviewRolloutEvaluationSignal,
} from '../core/reviewRolloutEvaluator';
import {
	buildReviewKnowledgeSteward,
	formatReviewKnowledgeStewardSummary,
	REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS,
	REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS,
	type ReviewKnowledgePatternSignal,
	type ReviewKnowledgeStewardInput,
} from '../core/reviewKnowledgeSteward';
import {
	buildReviewLoopOrchestration,
	formatReviewLoopOrchestrationSummary,
	type ReviewLoopOrchestratorInput,
} from '../core/reviewLoopOrchestrator';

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
			const isRemediationWorkflowRoute = pathname === '/api/agent/remediation-workflow';
			const isRemediationOutcomeLearnerRoute = pathname === '/api/agent/remediation-outcome-learner';
			const isTestFirstRoute = pathname === '/api/agent/test-first';
			const isReviewFeedbackRoute = pathname === '/api/agent/review-feedback';
			const isReviewChangeSimulatorRoute = pathname === '/api/agent/review-change-simulator';
			const isReviewRolloutRoute = pathname === '/api/agent/review-rollout';
			const isReviewRolloutEvaluationRoute = pathname === '/api/agent/review-rollout-evaluation';
			const isKnowledgeStewardRoute = pathname === '/api/agent/knowledge-steward';
			const isOutcomeKnowledgeLoopRoute = pathname === '/api/agent/outcome-knowledge-loop';
			const isSafetyGovernorRoute = pathname === '/api/agent/safety-governor';
			const isEvidenceGraphRoute = pathname === '/api/agent/evidence-graph';
			const isDecisionAuditRoute = pathname === '/api/agent/decision-audit';
			const isRemediationPlaybookRoute = pathname === '/api/agent/remediation-playbook';
			const isRemediationRiskRoute = pathname === '/api/agent/remediation-risk';
			const isRemediationPortfolioRoute = pathname === '/api/agent/remediation-portfolio';
			const isReviewLoopRoute = pathname === '/api/agent/review-loop';
			if (!pathname.startsWith('/api/agent/jobs') && !isObservabilityRoute && !isCiRemediationRoute && !isCiRemediationStatusRoute && !isRegressionTriageRoute && !isRemediationWorkflowRoute && !isRemediationOutcomeLearnerRoute && !isTestFirstRoute && !isReviewFeedbackRoute && !isReviewChangeSimulatorRoute && !isReviewRolloutRoute && !isReviewRolloutEvaluationRoute && !isKnowledgeStewardRoute && !isOutcomeKnowledgeLoopRoute && !isSafetyGovernorRoute && !isEvidenceGraphRoute && !isDecisionAuditRoute && !isRemediationPlaybookRoute && !isRemediationRiskRoute && !isRemediationPortfolioRoute && !isReviewLoopRoute) {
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

			if (isReviewLoopRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewLoopOrchestratorRequest(await readJsonBody(req));
				const plan = buildReviewLoopOrchestration(request);
				sendJson(res, 200, { ...plan, summary: formatReviewLoopOrchestrationSummary(plan) });
				return;
			}

			if (isRemediationPortfolioRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRemediationPortfolioRequest(await readJsonBody(req));
				const plan = getRemediationPortfolio(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRemediationPortfolioSummary(plan) });
				return;
			}

			if (isRemediationRiskRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRemediationRiskScoreRequest(await readJsonBody(req));
				const plan = getRemediationRiskScore(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRemediationRiskSummary(plan) });
				return;
			}

			if (isRemediationPlaybookRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRemediationPlaybookRequest(await readJsonBody(req));
				const plan = getRemediationPlaybook(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRemediationPlaybookSummary(plan) });
				return;
			}

			if (isDecisionAuditRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseDecisionAuditRequest(await readJsonBody(req));
				const plan = getDecisionAudit(manager, request);
				sendJson(res, 200, { ...plan, summary: formatDecisionAuditSummary(plan) });
				return;
			}

			if (isEvidenceGraphRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseEvidenceGraphRequest(await readJsonBody(req));
				const plan = getEvidenceGraph(manager, request);
				sendJson(res, 200, { ...plan, summary: formatEvidenceGraphSummary(plan) });
				return;
			}

			if (isSafetyGovernorRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseSafetyGovernorRequest(await readJsonBody(req));
				const plan = getSafetyGovernance(manager, request);
				sendJson(res, 200, { ...plan, summary: formatSafetyGovernorSummary(plan) });
				return;
			}

			if (isOutcomeKnowledgeLoopRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewOutcomeKnowledgeLoopRequest(await readJsonBody(req));
				const plan = buildReviewOutcomeKnowledgeLoop(request);
				sendJson(res, 200, { ...plan, summary: formatReviewOutcomeKnowledgeLoopSummary(plan) });
				return;
			}

			if (isKnowledgeStewardRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewKnowledgeStewardRequest(await readJsonBody(req));
				const plan = buildReviewKnowledgeSteward(request);
				sendJson(res, 200, { ...plan, summary: formatReviewKnowledgeStewardSummary(plan) });
				return;
			}

			if (isReviewRolloutEvaluationRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewRolloutEvaluationRequest(await readJsonBody(req));
				const plan = buildReviewRolloutEvaluation(request);
				sendJson(res, 200, { ...plan, summary: formatReviewRolloutEvaluationSummary(plan) });
				return;
			}

			if (isReviewRolloutRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewRolloutRequest(await readJsonBody(req));
				const plan = buildReviewRolloutPlan(request);
				sendJson(res, 200, { ...plan, summary: formatReviewRolloutSummary(plan) });
				return;
			}

			if (isReviewChangeSimulatorRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewChangeSimulatorRequest(await readJsonBody(req));
				const plan = buildReviewChangeSimulation(request);
				sendJson(res, 200, { ...plan, summary: formatReviewChangeSimulationSummary(plan) });
				return;
			}

			if (isReviewFeedbackRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseReviewFeedbackOptimizationRequest(await readJsonBody(req));
				const plan = buildReviewFeedbackOptimization(request);
				sendJson(res, 200, { ...plan, summary: formatReviewFeedbackOptimizationSummary(plan) });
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

			if (isRemediationOutcomeLearnerRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRemediationOutcomeLearnerRequest(await readJsonBody(req));
				const plan = getRemediationOutcomeLearning(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRemediationOutcomeLearningSummary(plan) });
				return;
			}

			if (isRemediationWorkflowRoute) {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const request = parseRemediationWorkflowRequest(await readJsonBody(req));
				const plan = getRemediationWorkflowOrchestration(manager, request);
				sendJson(res, 200, { ...plan, summary: formatRemediationWorkflowOrchestrationSummary(plan) });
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

function parseReviewLoopOrchestratorRequest(value: unknown): ReviewLoopOrchestratorInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	if (body.baseline === undefined && body.candidates !== undefined) {
		throw new HttpBadRequest('baseline is required when candidates are provided.');
	}
	const candidateId = body.candidateId === undefined ? undefined : parseNonEmptyString(body.candidateId, 'candidateId');
	if (candidateId && !REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(candidateId)) {
		throw new HttpBadRequest('candidateId must be a stable identifier of at most 80 characters.');
	}
	return {
		...parseReviewFeedbackOptimizationRequest(body),
		...(body.baseline !== undefined ? parseReviewChangeSimulatorRequest(body) : {}),
		...(candidateId ? { candidateId } : {}),
		...(body.rollout !== undefined ? { rollout: parseReviewRolloutOptions(body.rollout) } : {}),
		...(body.patterns !== undefined ? { patterns: parseKnowledgePatterns(body.patterns) } : {}),
		...(body.existingKnowledgeIds !== undefined ? { existingKnowledgeIds: parseExistingKnowledgeIds(body.existingKnowledgeIds) } : {}),
	};
}

function parseRemediationPortfolioRequest(value: unknown): RemediationPortfolioOptions {
	return parseRemediationRiskScoreRequest(value);
}

function parseRemediationRiskScoreRequest(value: unknown): RemediationRiskScoreOptions {
	return parseRemediationPlaybookRequest(value);
}

function parseRemediationPlaybookRequest(value: unknown): RemediationPlaybookOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawJobIds = body.jobIds ?? body.job_ids;
	const rawOutcomes = body.outcomes ?? body.outcome_patterns ?? body.patterns;
	const rawEvaluateRollout = body.evaluateRollout ?? body.evaluate_rollout;
	if (rawEvaluateRollout !== undefined && typeof rawEvaluateRollout !== 'boolean') {
		throw new HttpBadRequest('evaluateRollout must be a boolean.');
	}
	return {
		...(rawJobIds !== undefined ? { jobIds: parseStableIdArray(rawJobIds, 'jobIds', REMEDIATION_PLAYBOOK_MAX_JOBS) } : {}),
		...(rawOutcomes !== undefined ? { outcomes: parseOutcomeKnowledgePatterns(rawOutcomes) } : {}),
		...(rawEvaluateRollout !== undefined ? { evaluateRollout: rawEvaluateRollout } : {}),
	};
}

function parseDecisionAuditRequest(value: unknown): DecisionAuditOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	return {
		...parseSafetyGovernorRequest(body),
		...parseEvidenceGraphRequest(body),
	};
}

function parseEvidenceGraphRequest(value: unknown): EvidenceGraphOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawJobIds = body.jobIds ?? body.job_ids;
	const rawRollouts = body.rollouts ?? body.rollout_evaluations;
	const rawKnowledge = body.knowledge ?? body.knowledge_recommendations;
	return {
		...(rawJobIds !== undefined ? { jobIds: parseStableIdArray(rawJobIds, 'jobIds') } : {}),
		...(rawRollouts !== undefined ? { rollouts: parseEvidenceRollouts(rawRollouts) } : {}),
		...(rawKnowledge !== undefined ? { knowledge: parseEvidenceKnowledge(rawKnowledge) } : {}),
	};
}

function parseEvidenceRollouts(value: unknown): EvidenceRolloutSignal[] {
	if (!Array.isArray(value) || value.length > EVIDENCE_GRAPH_MAX_ROLLOUTS) {
		throw new HttpBadRequest(`rollouts must be an array of at most ${EVIDENCE_GRAPH_MAX_ROLLOUTS} aggregate signals.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const field = `rollouts[${index}]`;
		const record = expectJsonRecord(entry, `${field} must be a JSON object.`);
		const runId = parseEvaluationId(record.runId ?? record.run_id, `${field}.runId`);
		if (ids.has(runId)) {
			throw new HttpBadRequest(`${field}.runId must be unique.`);
		}
		ids.add(runId);
		const rawJobId = record.jobId ?? record.job_id;
		const rawFindingId = record.findingId ?? record.finding_id;
		const rawCandidateId = record.candidateId ?? record.candidate_id;
		const jobId = rawJobId === undefined ? undefined : parseEvaluationId(rawJobId, `${field}.jobId`);
		const findingId = rawFindingId === undefined ? undefined : parseEvaluationId(rawFindingId, `${field}.findingId`);
		const candidateId = rawCandidateId === undefined ? undefined : parseEvaluationId(rawCandidateId, `${field}.candidateId`);
		const status = record.status;
		if (status !== 'completed' && status !== 'running' && status !== 'failed' && status !== 'cancelled') {
			throw new HttpBadRequest(`${field}.status must be completed, running, failed, or cancelled.`);
		}
		const decision = record.decision;
		if (decision !== 'continue' && decision !== 'promote' && decision !== 'rollback_review' && decision !== 'manual_review' && decision !== 'insufficient_evidence') {
			throw new HttpBadRequest(`${field}.decision is invalid.`);
		}
		const sampleSize = parseOptionalNumber(record.sampleSize ?? record.sample_size, `${field}.sampleSize`, 0, undefined, true);
		const totalExpected = parseOptionalNumber(record.totalExpected ?? record.total_expected, `${field}.totalExpected`, 0, undefined, true);
		return {
			runId,
			...(jobId ? { jobId } : {}),
			...(findingId ? { findingId } : {}),
			...(candidateId ? { candidateId } : {}),
			status,
			decision,
			...(sampleSize !== undefined ? { sampleSize } : {}),
			...(totalExpected !== undefined ? { totalExpected } : {}),
		};
	});
}

function parseEvidenceKnowledge(value: unknown): EvidenceKnowledgeSignal[] {
	if (!Array.isArray(value) || value.length > EVIDENCE_GRAPH_MAX_KNOWLEDGE) {
		throw new HttpBadRequest(`knowledge must be an array of at most ${EVIDENCE_GRAPH_MAX_KNOWLEDGE} aggregate signals.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const field = `knowledge[${index}]`;
		const record = expectJsonRecord(entry, `${field} must be a JSON object.`);
		const id = parseEvaluationId(record.id, `${field}.id`);
		if (ids.has(id)) {
			throw new HttpBadRequest(`${field}.id must be unique.`);
		}
		ids.add(id);
		const rawPatternId = record.patternId ?? record.pattern_id;
		const patternId = rawPatternId === undefined ? undefined : parseEvaluationId(rawPatternId, `${field}.patternId`);
		const rawFindingIds = record.findingIds ?? record.finding_ids;
		const rawJobIds = record.jobIds ?? record.job_ids;
		const findingIds = rawFindingIds === undefined ? undefined : parseStableIdArray(rawFindingIds, `${field}.findingIds`);
		const jobIds = rawJobIds === undefined ? undefined : parseStableIdArray(rawJobIds, `${field}.jobIds`);
		const kind = record.kind;
		if (kind !== 'knowledge' && kind !== 'rule' && kind !== 'manual_review') {
			throw new HttpBadRequest(`${field}.kind is invalid.`);
		}
		const validation = record.validation;
		if (validation !== 'benchmark' && validation !== 'manual_review') {
			throw new HttpBadRequest(`${field}.validation is invalid.`);
		}
		const status = record.status;
		if (status !== undefined && status !== 'approval_required' && status !== 'manual_review' && status !== 'none') {
			throw new HttpBadRequest(`${field}.status is invalid.`);
		}
		return {
			id,
			...(patternId ? { patternId } : {}),
			...(findingIds ? { findingIds } : {}),
			...(jobIds ? { jobIds } : {}),
			kind,
			validation,
			...(status ? { status } : {}),
		};
	});
}

function parseSafetyGovernorRequest(value: unknown): SafetyGovernorOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawJobIds = body.jobIds ?? body.job_ids;
	return {
		...(rawJobIds !== undefined ? { jobIds: parseStableIdArray(rawJobIds, 'jobIds') } : {}),
		...(body.actions !== undefined ? { actions: parseSafetyActions(body.actions) } : {}),
	};
}

function parseSafetyActions(value: unknown): SafetyActionRequest[] {
	if (!Array.isArray(value) || value.length > SAFETY_GOVERNOR_MAX_ACTIONS) {
		throw new HttpBadRequest(`actions must be an array of at most ${SAFETY_GOVERNOR_MAX_ACTIONS} stable requests.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const field = `actions[${index}]`;
		const record = expectJsonRecord(entry, `${field} must be a JSON object.`);
		const id = parseStableIdentifier(record.id, `${field}.id`);
		if (ids.has(id)) {
			throw new HttpBadRequest(`${field}.id must be unique.`);
		}
		ids.add(id);
		const type = record.type;
		if (type !== 'retry' && type !== 'test_first' && type !== 'apply' && type !== 'rollout') {
			throw new HttpBadRequest(`${field}.type must be retry, test_first, apply, or rollout.`);
		}
		const rawJobId = record.jobId ?? record.job_id;
		const rawFindingId = record.findingId ?? record.finding_id;
		const jobId = rawJobId === undefined ? undefined : parseStableIdentifier(rawJobId, `${field}.jobId`);
		const findingId = rawFindingId === undefined ? undefined : parseStableIdentifier(rawFindingId, `${field}.findingId`);
		const rawDependsOn = record.dependsOn ?? record.depends_on;
		const dependsOn = rawDependsOn === undefined
			? undefined
			: parseStableIdArray(rawDependsOn, `${field}.dependsOn`, SAFETY_GOVERNOR_MAX_DEPENDENCIES);
		const rawUsage = record.usage;
		const usage = rawUsage === undefined ? undefined : expectJsonRecord(rawUsage, `${field}.usage must be a JSON object.`);
		const runsCompleted = usage === undefined
			? undefined
			: parseOptionalNumber(usage.runsCompleted ?? usage.runs_completed, `${field}.usage.runsCompleted`, 0, undefined, true);
		return {
			id,
			type,
			...(jobId ? { jobId } : {}),
			...(findingId ? { findingId } : {}),
			...(dependsOn ? { dependsOn } : {}),
			...(record.rollout !== undefined ? { rollout: parseReviewRolloutEvaluationRequest(record.rollout) } : {}),
			...(usage !== undefined ? { usage: { ...(runsCompleted !== undefined ? { runsCompleted } : {}) } } : {}),
		};
	});
}

function parseReviewOutcomeKnowledgeLoopRequest(value: unknown): ReviewOutcomeKnowledgeLoopInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawOutcomes = body.outcomes ?? body.outcome_patterns ?? body.patterns;
	const rawExistingIds = body.existingKnowledgeIds ?? body.existing_knowledge_ids;
	const rawCiFeedback = body.ciFeedback ?? body.ci_feedback;
	return {
		...(body.lifecycle !== undefined ? { lifecycle: parseLifecycleSignal(body.lifecycle) } : {}),
		...(body.benchmarks !== undefined ? { benchmarks: parseBenchmarkSignals(body.benchmarks) } : {}),
		...(rawCiFeedback !== undefined ? { ciFeedback: parseCiFeedbackSignal(rawCiFeedback) } : {}),
		...(rawOutcomes !== undefined ? { outcomes: parseOutcomeKnowledgePatterns(rawOutcomes) } : {}),
		...(rawExistingIds !== undefined ? { existingKnowledgeIds: parseExistingKnowledgeIds(rawExistingIds) } : {}),
	};
}

function parseOutcomeKnowledgePatterns(value: unknown): ReviewOutcomeKnowledgeSignal[] {
	if (!Array.isArray(value) || value.length > REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS) {
		throw new HttpBadRequest(`outcomes must be an array of at most ${REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS} aggregate signals.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const field = `outcomes[${index}]`;
		const record = expectJsonRecord(entry, `${field} must be a JSON object.`);
		const failureStage = parseOutcomeFailureStage(record.failureStage ?? record.failure_stage, `${field}.failureStage`);
		const rawId = record.id ?? record.patternId ?? record.pattern_id;
		const id = rawId === undefined
			? failureStage ? `outcome-${failureStage}` : undefined
			: parseStableIdentifier(rawId, `${field}.id`);
		if (!id) {
			throw new HttpBadRequest(`${field}.id or failureStage is required.`);
		}
		if (ids.has(id)) {
			throw new HttpBadRequest(`${field}.id must be unique.`);
		}
		ids.add(id);
		const total = parseNumber(record.total ?? record.outcomes, `${field}.total`, 1, undefined, true);
		const recovered = record.recovered === undefined
			? undefined
			: parseNumber(record.recovered, `${field}.recovered`, 0, undefined, true);
		const recurring = record.recurring === undefined
			? recovered !== undefined
				? parseNumber(record.outcomes ?? record.total, `${field}.outcomes`, 1, undefined, true) - recovered
				: undefined
			: parseNumber(record.recurring, `${field}.recurring`, 0, undefined, true);
		const resolvedValue = record.resolved ?? record.recovered;
		const resolved = resolvedValue === undefined
			? undefined
			: parseNumber(resolvedValue, `${field}.resolved`, 0, undefined, true);
		const falsePositiveValue = record.falsePositives ?? record.false_positives;
		const falsePositives = falsePositiveValue === undefined
			? undefined
			: parseNumber(falsePositiveValue, `${field}.falsePositives`, 0, undefined, true);
		if ((recurring ?? 0) < 0 || (recurring ?? 0) > total || (resolved ?? 0) > total || (falsePositives ?? 0) > total) {
			throw new HttpBadRequest(`${field} counts cannot exceed total.`);
		}
		const rawFindingIds = record.findingIds ?? record.finding_ids;
		const rawJobIds = record.jobIds ?? record.job_ids;
		const findingIds = rawFindingIds === undefined ? undefined : parseStableIdArray(rawFindingIds, `${field}.findingIds`);
		const jobIds = rawJobIds === undefined ? undefined : parseStableIdArray(rawJobIds, `${field}.jobIds`);
		const testFirstComplete = parseOptionalNumber(record.testFirstComplete ?? record.test_first_complete, `${field}.testFirstComplete`, 0, undefined, true);
		const testFirstIncomplete = parseOptionalNumber(record.testFirstIncomplete ?? record.test_first_incomplete, `${field}.testFirstIncomplete`, 0, undefined, true);
		const postApplyPassed = parseOptionalNumber(record.postApplyPassed ?? record.post_apply_passed, `${field}.postApplyPassed`, 0, undefined, true);
		const postApplyFailed = parseOptionalNumber(record.postApplyFailed ?? record.post_apply_failed, `${field}.postApplyFailed`, 0, undefined, true);
		return {
			id,
			...(failureStage ? { failureStage } : {}),
			...(findingIds ? { findingIds } : {}),
			...(jobIds ? { jobIds } : {}),
			...(record.fileGlob !== undefined || record.file_glob !== undefined
				? { fileGlob: parseReviewChangeText(record.fileGlob ?? record.file_glob, `${field}.fileGlob`) }
				: {}),
			...(record.category !== undefined ? { category: parseReviewChangeText(record.category, `${field}.category`) } : {}),
			total,
			...(recurring !== undefined ? { recurring } : {}),
			...(resolved !== undefined ? { resolved } : {}),
			...(falsePositives !== undefined ? { falsePositives } : {}),
			...(testFirstComplete !== undefined ? { testFirstComplete } : {}),
			...(testFirstIncomplete !== undefined ? { testFirstIncomplete } : {}),
			...(postApplyPassed !== undefined ? { postApplyPassed } : {}),
			...(postApplyFailed !== undefined ? { postApplyFailed } : {}),
		};
	});
}

function parseOutcomeFailureStage(value: unknown, field: string): ReviewOutcomeKnowledgeSignal['failureStage'] {
	if (value === undefined) {
		return undefined;
	}
	const stages = ['generate', 'pre_apply_verification', 'approval', 'apply', 'post_apply_verification', 'runtime'] as const;
	if (!stages.includes(value as typeof stages[number])) {
		throw new HttpBadRequest(`${field} must be a valid remediation failure stage.`);
	}
	return value as ReviewOutcomeKnowledgeSignal['failureStage'];
}

function parseStableIdentifier(value: unknown, field: string): string {
	const id = parseNonEmptyString(value, field);
	if (!REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)) {
		throw new HttpBadRequest(`${field} must be a stable identifier of at most 80 characters.`);
	}
	return id;
}

function parseStableIdArray(value: unknown, field: string, maximum: number = REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES): string[] {
	if (!Array.isArray(value) || value.length > maximum) {
		throw new HttpBadRequest(`${field} must be an array of at most ${maximum} stable identifiers.`);
	}
	const ids = value.map((entry, index) => parseStableIdentifier(entry, `${field}[${index}]`));
	if (new Set(ids).size !== ids.length) {
		throw new HttpBadRequest(`${field} must be unique.`);
	}
	return ids;
}

function parseReviewKnowledgeStewardRequest(value: unknown): ReviewKnowledgeStewardInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	return {
		...(body.lifecycle !== undefined ? { lifecycle: parseLifecycleSignal(body.lifecycle) } : {}),
		...(body.benchmarks !== undefined ? { benchmarks: parseBenchmarkSignals(body.benchmarks) } : {}),
		...(body.ciFeedback !== undefined ? { ciFeedback: parseCiFeedbackSignal(body.ciFeedback) } : {}),
		...(body.patterns !== undefined ? { patterns: parseKnowledgePatterns(body.patterns) } : {}),
		...(body.existingKnowledgeIds !== undefined ? { existingKnowledgeIds: parseExistingKnowledgeIds(body.existingKnowledgeIds) } : {}),
	};
}

function parseKnowledgePatterns(value: unknown): ReviewKnowledgePatternSignal[] {
	if (!Array.isArray(value) || value.length > REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS) {
		throw new HttpBadRequest(`patterns must be an array of at most ${REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS} aggregate signals.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const record = expectJsonRecord(entry, `patterns[${index}] must be a JSON object.`);
		const id = parseNonEmptyString(record.id, `patterns[${index}].id`);
		if (!REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)) {
			throw new HttpBadRequest(`patterns[${index}].id must be a stable identifier of at most 80 characters.`);
		}
		if (ids.has(id)) {
			throw new HttpBadRequest(`patterns[${index}].id must be unique.`);
		}
		ids.add(id);
		const total = parseNumber(record.total, `patterns[${index}].total`, 1, undefined, true);
		const recurring = record.recurring === undefined ? undefined : parseNumber(record.recurring, `patterns[${index}].recurring`, 0, undefined, true);
		const resolved = record.resolved === undefined ? undefined : parseNumber(record.resolved, `patterns[${index}].resolved`, 0, undefined, true);
		const falsePositives = record.falsePositives === undefined ? undefined : parseNumber(record.falsePositives, `patterns[${index}].falsePositives`, 0, undefined, true);
		if ((recurring ?? 0) > total || (resolved ?? 0) > total || (falsePositives ?? 0) > total) {
			throw new HttpBadRequest(`patterns[${index}] counts cannot exceed total.`);
		}
		return {
			id,
			...(record.fileGlob !== undefined ? { fileGlob: parseReviewChangeText(record.fileGlob, `patterns[${index}].fileGlob`) } : {}),
			...(record.category !== undefined ? { category: parseReviewChangeText(record.category, `patterns[${index}].category`) } : {}),
			total,
			...(recurring !== undefined ? { recurring } : {}),
			...(resolved !== undefined ? { resolved } : {}),
			...(falsePositives !== undefined ? { falsePositives } : {}),
		};
	});
}

function parseExistingKnowledgeIds(value: unknown): string[] {
	if (!Array.isArray(value) || value.length > REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS) {
		throw new HttpBadRequest(`existingKnowledgeIds must be an array of at most ${REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS} stable identifiers.`);
	}
	const ids = new Set<string>();
	for (const [index, entry] of value.entries()) {
		const id = parseNonEmptyString(entry, `existingKnowledgeIds[${index}]`);
		if (!REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)) {
			throw new HttpBadRequest(`existingKnowledgeIds[${index}] must be a stable identifier of at most 80 characters.`);
		}
		if (ids.has(id)) {
			throw new HttpBadRequest(`existingKnowledgeIds[${index}] must be unique.`);
		}
		ids.add(id);
	}
	return [...ids];
}

function parseReviewRolloutEvaluationRequest(value: unknown): ReviewRolloutEvaluatorInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	if (body.baseline === undefined) {
		throw new HttpBadRequest('baseline is required.');
	}
	if (body.candidate === undefined) {
		throw new HttpBadRequest('candidate is required.');
	}
	const candidates = parseReviewChangeCandidates([body.candidate]);
	return {
		baseline: parseReviewChangeSignal(body.baseline, 'baseline'),
		candidate: candidates[0],
		...(body.rollout !== undefined ? { rollout: parseReviewRolloutOptions(body.rollout) } : {}),
		evaluation: parseReviewRolloutEvaluation(body.evaluation),
	};
}

function parseReviewRolloutEvaluation(value: unknown): ReviewRolloutEvaluationSignal {
	const record = expectJsonRecord(value, 'evaluation must be a JSON object.');
	const runId = parseEvaluationId(record.runId ?? record.run_id, 'evaluation.runId');
	const rawJobId = record.jobId ?? record.job_id;
	const rawFindingId = record.findingId ?? record.finding_id;
	const jobId = rawJobId === undefined ? undefined : parseEvaluationId(rawJobId, 'evaluation.jobId');
	const findingId = rawFindingId === undefined ? undefined : parseEvaluationId(rawFindingId, 'evaluation.findingId');
	const status = record.status;
	if (status !== 'completed' && status !== 'running' && status !== 'failed' && status !== 'cancelled') {
		throw new HttpBadRequest('evaluation.status must be completed, running, failed, or cancelled.');
	}
	return {
		runId,
		...(jobId ? { jobId } : {}),
		...(findingId ? { findingId } : {}),
		status,
		sampleSize: parseNumber(record.sampleSize ?? record.sample_size, 'evaluation.sampleSize', 1, REVIEW_ROLLOUT_MAX_SAMPLE_SIZE, true),
		totalExpected: parseNumber(record.totalExpected ?? record.total_expected, 'evaluation.totalExpected', 0, undefined, true),
		recall: parseNumber(record.recall, 'evaluation.recall', 0, 1, false),
		falsePositiveRate: parseNumber(record.falsePositiveRate ?? record.false_positive_rate, 'evaluation.falsePositiveRate', 0, 1, false),
		anchorAccuracy: parseNumber(record.anchorAccuracy ?? record.anchor_accuracy, 'evaluation.anchorAccuracy', 0, 1, false),
		averageScore: parseNumber(record.averageScore ?? record.average_score, 'evaluation.averageScore', 0, 1, false),
	};
}

function parseEvaluationId(value: unknown, field: string): string {
	const id = parseNonEmptyString(value, field);
	if (!REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)) {
		throw new HttpBadRequest(`${field} must be a stable identifier of at most 80 characters.`);
	}
	return id;
}

function parseReviewRolloutRequest(value: unknown): ReviewRolloutPlannerInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const simulationRequest = parseReviewChangeSimulatorRequest(body);
	const candidateId = body.candidateId === undefined ? undefined : parseNonEmptyString(body.candidateId, 'candidateId');
	if (candidateId && !REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(candidateId)) {
		throw new HttpBadRequest('candidateId must be a stable identifier of at most 80 characters.');
	}
	return {
		...simulationRequest,
		...(candidateId ? { candidateId } : {}),
		...(body.rollout !== undefined ? { rollout: parseReviewRolloutOptions(body.rollout) } : {}),
	};
}

function parseReviewRolloutOptions(value: unknown): ReviewRolloutOptions {
	const record = expectJsonRecord(value, 'rollout must be a JSON object.');
	const schedule = record.schedule === undefined ? undefined : parseReviewRolloutSchedule(record.schedule);
	const rollback = record.rollback === undefined ? undefined : parseReviewRolloutRollback(record.rollback);
	return {
		...(record.sampleSize !== undefined ? { sampleSize: parseNumber(record.sampleSize, 'rollout.sampleSize', REVIEW_ROLLOUT_MIN_SAMPLE_SIZE, REVIEW_ROLLOUT_MAX_SAMPLE_SIZE, true) } : {}),
		...(record.canaryPercent !== undefined ? { canaryPercent: parseNumber(record.canaryPercent, 'rollout.canaryPercent', REVIEW_ROLLOUT_MIN_CANARY_PERCENT, REVIEW_ROLLOUT_MAX_CANARY_PERCENT, true) } : {}),
		...(schedule ? { schedule } : {}),
		...(rollback ? { rollback } : {}),
	};
}

function parseReviewRolloutSchedule(value: unknown): NonNullable<ReviewRolloutOptions['schedule']> {
	const record = expectJsonRecord(value, 'rollout.schedule must be a JSON object.');
	return {
		...(record.intervalMinutes !== undefined ? { intervalMinutes: parseNumber(record.intervalMinutes, 'rollout.schedule.intervalMinutes', REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES, REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES, true) } : {}),
		...(record.maxRuns !== undefined ? { maxRuns: parseNumber(record.maxRuns, 'rollout.schedule.maxRuns', REVIEW_ROLLOUT_MIN_RUNS, REVIEW_ROLLOUT_MAX_RUNS, true) } : {}),
	};
}

function parseReviewRolloutRollback(value: unknown): NonNullable<ReviewRolloutOptions['rollback']> {
	const record = expectJsonRecord(value, 'rollout.rollback must be a JSON object.');
	return {
		...(record.recallDrop !== undefined ? { recallDrop: parseNumber(record.recallDrop, 'rollout.rollback.recallDrop', 0, 1, false) } : {}),
		...(record.falsePositiveIncrease !== undefined ? { falsePositiveIncrease: parseNumber(record.falsePositiveIncrease, 'rollout.rollback.falsePositiveIncrease', 0, 1, false) } : {}),
		...(record.averageScoreDrop !== undefined ? { averageScoreDrop: parseNumber(record.averageScoreDrop, 'rollout.rollback.averageScoreDrop', 0, 1, false) } : {}),
		...(record.anchorAccuracyDrop !== undefined ? { anchorAccuracyDrop: parseNumber(record.anchorAccuracyDrop, 'rollout.rollback.anchorAccuracyDrop', 0, 1, false) } : {}),
	};
}

function parseReviewChangeSimulatorRequest(value: unknown): ReviewChangeSimulatorInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	if (body.baseline === undefined) {
		throw new HttpBadRequest('baseline is required.');
	}
	return {
		baseline: parseReviewChangeSignal(body.baseline, 'baseline'),
		...(body.candidates !== undefined ? { candidates: parseReviewChangeCandidates(body.candidates) } : {}),
	};
}

function parseReviewChangeSignal(value: unknown, field: string): ReviewChangeSignal {
	const record = expectJsonRecord(value, `${field} must be a JSON object.`);
	const profile = record.profile === undefined ? undefined : parseReviewChangeText(record.profile, `${field}.profile`);
	const model = record.model === undefined ? undefined : parseReviewChangeText(record.model, `${field}.model`);
	const promptVariant = record.promptVariant === undefined ? undefined : parseReviewChangeText(record.promptVariant, `${field}.promptVariant`);
	return {
		...(profile ? { profile } : {}),
		...(model ? { model } : {}),
		...(promptVariant ? { promptVariant } : {}),
		totalCases: parseNumber(record.totalCases, `${field}.totalCases`, 1, undefined, true),
		totalExpected: parseNumber(record.totalExpected, `${field}.totalExpected`, 0, undefined, true),
		recall: parseNumber(record.recall, `${field}.recall`, 0, 1, false),
		falsePositiveRate: parseNumber(record.falsePositiveRate, `${field}.falsePositiveRate`, 0, 1, false),
		anchorAccuracy: parseNumber(record.anchorAccuracy, `${field}.anchorAccuracy`, 0, 1, false),
		averageScore: parseNumber(record.averageScore, `${field}.averageScore`, 0, 1, false),
	};
}

function parseReviewChangeCandidates(value: unknown): ReviewChangeCandidate[] {
	if (!Array.isArray(value) || value.length > REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES) {
		throw new HttpBadRequest(`candidates must be an array of at most ${REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES} aggregate signals.`);
	}
	const ids = new Set<string>();
	return value.map((entry, index) => {
		const record = expectJsonRecord(entry, `candidates[${index}] must be a JSON object.`);
		const id = parseNonEmptyString(record.id, `candidates[${index}].id`);
		if (!REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(id)) {
			throw new HttpBadRequest(`candidates[${index}].id must be a stable identifier of at most 80 characters.`);
		}
		if (ids.has(id)) {
			throw new HttpBadRequest(`candidates[${index}].id must be unique.`);
		}
		ids.add(id);
		return { id, ...parseReviewChangeSignal(record, `candidates[${index}]`) };
	});
}

function parseReviewChangeText(value: unknown, field: string): string {
	const text = parseNonEmptyString(value, field);
	if (text.length > 120 || /[\r\n]/.test(text)) {
		throw new HttpBadRequest(`${field} must be a single-line identifier of at most 120 characters.`);
	}
	return text;
}

function parseReviewFeedbackOptimizationRequest(value: unknown): ReviewFeedbackOptimizationInput {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	return {
		...(body.lifecycle !== undefined ? { lifecycle: parseLifecycleSignal(body.lifecycle) } : {}),
		...(body.benchmarks !== undefined ? { benchmarks: parseBenchmarkSignals(body.benchmarks) } : {}),
		...(body.ciFeedback !== undefined ? { ciFeedback: parseCiFeedbackSignal(body.ciFeedback) } : {}),
		...(body.currentProfile !== undefined ? { currentProfile: parseNonEmptyString(body.currentProfile, 'currentProfile') } : {}),
		...(body.currentModel !== undefined ? { currentModel: parseNonEmptyString(body.currentModel, 'currentModel') } : {}),
	};
}

function parseLifecycleSignal(value: unknown): ReviewLifecycleSignal {
	const record = expectJsonRecord(value, 'lifecycle must be a JSON object.');
	const result: Record<string, number> = {};
	for (const field of ['totalFindings', 'dismissedFalsePositives', 'acceptedRisk', 'recurring', 'resolved']) {
		const parsed = parseOptionalNumber(record[field], `lifecycle.${field}`, 0, undefined, true);
		if (parsed !== undefined) {
			result[field] = parsed;
		}
	}
	return result as ReviewLifecycleSignal;
}

function parseBenchmarkSignals(value: unknown): ReviewBenchmarkSignal[] {
	if (!Array.isArray(value) || value.length > REVIEW_FEEDBACK_MAX_BENCHMARKS) {
		throw new HttpBadRequest(`benchmarks must be an array of at most ${REVIEW_FEEDBACK_MAX_BENCHMARKS} aggregate signals.`);
	}
	return value.map((entry, index) => {
		const record = expectJsonRecord(entry, `benchmarks[${index}] must be a JSON object.`);
		const model = record.model === undefined ? undefined : parseNonEmptyString(record.model, `benchmarks[${index}].model`);
		return {
			...(model ? { model } : {}),
			totalCases: parseNumber(record.totalCases, `benchmarks[${index}].totalCases`, 1, undefined, true),
			totalExpected: parseNumber(record.totalExpected, `benchmarks[${index}].totalExpected`, 0, undefined, true),
			recall: parseNumber(record.recall, `benchmarks[${index}].recall`, 0, 1, false),
			falsePositiveRate: parseNumber(record.falsePositiveRate, `benchmarks[${index}].falsePositiveRate`, 0, 1, false),
			anchorAccuracy: parseNumber(record.anchorAccuracy, `benchmarks[${index}].anchorAccuracy`, 0, 1, false),
			averageScore: parseNumber(record.averageScore, `benchmarks[${index}].averageScore`, 0, 1, false),
		};
	});
}

function parseCiFeedbackSignal(value: unknown): Partial<ReviewCiFeedbackSignal> {
	const record = expectJsonRecord(value, 'ciFeedback must be a JSON object.');
	const result: Record<string, number> = {};
	for (const field of ['failedFindings', 'manualReview', 'retryRecommended', 'recoveredFindings']) {
		const parsed = parseOptionalNumber(record[field], `ciFeedback.${field}`, 0, undefined, true);
		if (parsed !== undefined) {
			result[field] = parsed;
		}
	}
	if (record.recoveryRate !== undefined) {
		result.recoveryRate = parseNumber(record.recoveryRate, 'ciFeedback.recoveryRate', 0, 1, false);
	}
	return result as Partial<ReviewCiFeedbackSignal>;
}

function expectJsonRecord(value: unknown, message: string): Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new HttpBadRequest(message);
	}
	return value as Record<string, unknown>;
}

function parseNonEmptyString(value: unknown, field: string): string {
	if (typeof value !== 'string' || !value.trim()) {
		throw new HttpBadRequest(`${field} must be a non-empty string.`);
	}
	return value;
}

function parseOptionalNumber(
	value: unknown,
	field: string,
	minimum: number,
	maximum: number | undefined,
	integer: boolean,
): number | undefined {
	return value === undefined ? undefined : parseNumber(value, field, minimum, maximum, integer);
}

function parseNumber(
	value: unknown,
	field: string,
	minimum: number,
	maximum: number | undefined,
	integer: boolean,
): number {
	if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum
		|| (maximum !== undefined && value > maximum) || (integer && !Number.isInteger(value))) {
		throw new HttpBadRequest(`${field} must be ${integer ? 'an integer' : 'a finite number'} between ${minimum} and ${maximum ?? 'infinity'}.`);
	}
	return value;
}

function parseRemediationOutcomeLearnerRequest(value: unknown): RemediationOutcomeLearnerOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawJobIds = body.jobIds ?? body.job_ids;
	if (rawJobIds === undefined) {
		return {};
	}
	if (!Array.isArray(rawJobIds) || rawJobIds.length > REMEDIATION_OUTCOME_MAX_JOBS
		|| rawJobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new HttpBadRequest(`jobIds must be an array of at most ${REMEDIATION_OUTCOME_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(rawJobIds).size !== rawJobIds.length) {
		throw new HttpBadRequest('jobIds must be unique.');
	}
	return { jobIds: rawJobIds as string[] };
}

function parseRemediationWorkflowRequest(value: unknown): RemediationWorkflowOptions {
	const body = expectJsonRecord(value, 'Request body must be a JSON object.');
	const rawJobIds = body.jobIds ?? body.job_ids;
	let jobIds: string[] | undefined;
	if (rawJobIds !== undefined) {
		if (!Array.isArray(rawJobIds) || rawJobIds.length > REMEDIATION_WORKFLOW_MAX_JOBS
			|| rawJobIds.some(id => typeof id !== 'string' || !id.trim())) {
			throw new HttpBadRequest(`jobIds must be an array of at most ${REMEDIATION_WORKFLOW_MAX_JOBS} non-empty job IDs.`);
		}
		if (new Set(rawJobIds).size !== rawJobIds.length) {
			throw new HttpBadRequest('jobIds must be unique.');
		}
		jobIds = rawJobIds as string[];
	}
	const rawTrend = body.trend ?? body.trend_alert;
	const rawEvaluateRollout = body.evaluateRollout ?? body.evaluate_rollout;
	if (rawEvaluateRollout !== undefined && typeof rawEvaluateRollout !== 'boolean') {
		throw new HttpBadRequest('evaluateRollout must be a boolean.');
	}
	return {
		...(jobIds !== undefined ? { jobIds } : {}),
		...(rawTrend !== undefined ? { trend: parseRegressionTriageTrend(rawTrend) } : {}),
		...(rawEvaluateRollout !== undefined ? { evaluateRollout: rawEvaluateRollout } : {}),
	};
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
	if (error instanceof HttpBadRequest || error instanceof CiRemediationInputError || error instanceof RegressionTriageInputError || error instanceof RemediationWorkflowInputError || error instanceof RemediationOutcomeLearnerInputError || error instanceof SafetyGovernorInputError || error instanceof EvidenceGraphInputError || error instanceof RemediationPlaybookInputError || error instanceof SyntaxError) {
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
