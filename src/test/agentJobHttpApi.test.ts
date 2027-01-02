import * as assert from 'assert';
import * as http from 'http';
import { AgentJobManager } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import type { EvaluationRunMetrics } from '../core/observability';
import { createAgentJobHttpServer, type AgentJobHttpServerInstance } from '../mcp/jobHttpApi';

interface TestResponse {
	status: number;
	body: any;
	text: string;
	contentType?: string;
}

const finding: AgentLoopFinding = {
	id: 'finding-http',
	message: 'SQL injection',
	file: 'src/db.ts',
	line: 2,
};

const ciSarif = {
	runs: [{
		results: [{
			ruleId: 'OCR-HIGH',
			level: 'error',
			message: { text: 'SQL injection' },
			locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 2 } } }],
		}],
	}],
};

function request(
	port: number,
	method: string,
	path: string,
	body?: unknown,
	token = 'secret',
): Promise<TestResponse> {
	return new Promise((resolve, reject) => {
		const payload = body === undefined ? undefined : JSON.stringify(body);
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (payload) {
			headers['Content-Length'] = String(Buffer.byteLength(payload));
		}
		if (token) {
			headers['X-OCR-MCP-Token'] = token;
		}
		const req = http.request({ host: '127.0.0.1', port, method, path, headers }, res => {
			let text = '';
			res.setEncoding('utf8');
			res.on('data', chunk => {
				text += chunk;
			});
			res.on('end', () => {
				let body: any;
				try {
					body = text ? JSON.parse(text) : undefined;
				} catch {
					body = undefined;
				}
				resolve({ status: res.statusCode ?? 0, body, text, contentType: res.headers['content-type'] });
			});
		});
		req.on('error', reject);
		if (payload) {
			req.write(payload);
		}
		req.end();
	});
}

async function waitForHttpStatus(port: number, id: string, status: string): Promise<TestResponse> {
	const deadline = Date.now() + 1000;
	while (Date.now() < deadline) {
		const response = await request(port, 'GET', `/api/agent/jobs/${id}`);
		if (response.body.status === status) {
			return response;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for HTTP job ${id} to reach ${status}`);
}

suite('Agent Job HTTP API Test Suite', () => {
	let server: AgentJobHttpServerInstance | undefined;
	let manager: AgentJobManager;
	let evaluationRuns: EvaluationRunMetrics[];

	setup(async () => {
		evaluationRuns = [];
		manager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => ({ ran: true, passed: true, summary: 'passed' }),
			applyFix: async () => {},
			testFirst: {
				generateTest: async () => ({ filePath: 'src/example.test.ts', code: 'test code' }),
				runTest: async (_artifact, phase) => ({ ran: true, passed: phase === 'post_fix', summary: 'test result' }),
			},
		});
		server = createAgentJobHttpServer(manager, {
			getAuthToken: () => 'secret',
			resolveCandidateWorkspaceRoot: async candidateWorkspaceRoot => candidateWorkspaceRoot,
			getEvaluationRuns: () => evaluationRuns,
		});
		await server.start(0);
	});

	teardown(async () => {
		await server?.stop();
		server = undefined;
	});

	test('requires authentication before creating a job', async () => {
		const response = await request(server!.port, 'POST', '/api/agent/jobs', {
			finding,
			candidateWorkspaceRoot: '/tmp/candidate',
		}, '');
		assert.strictEqual(response.status, 401);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('creates, approves, and applies a job through the HTTP API', async () => {
		const created = await request(server!.port, 'POST', '/api/agent/jobs', {
			finding,
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(created.status, 202);
		const id = created.body.id as string;
		await waitForHttpStatus(server!.port, id, 'approval_required');

		const approved = await request(server!.port, 'POST', `/api/agent/jobs/${id}/approve`);
		assert.strictEqual(approved.status, 200);
		const applied = await waitForHttpStatus(server!.port, id, 'applied');
		assert.strictEqual(applied.body.approved, true);
	});

	test('creates and approves a test-first job through the HTTP API', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/test-first', {
			finding,
			candidateWorkspaceRoot: '/tmp/candidate',
		}, '');
		assert.strictEqual(unauthorized.status, 401);
		const created = await request(server!.port, 'POST', '/api/agent/test-first', {
			finding,
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(created.status, 202);
		const id = created.body.id as string;
		await waitForHttpStatus(server!.port, id, 'approval_required');
		const pending = await request(server!.port, 'GET', `/api/agent/jobs/${id}`);
		assert.strictEqual(pending.body.testFirst.preFix.passed, false);
		const approved = await request(server!.port, 'POST', `/api/agent/jobs/${id}/approve`);
		assert.strictEqual(approved.status, 200);
		const applied = await waitForHttpStatus(server!.port, id, 'applied');
		assert.strictEqual(applied.body.testFirst.postFix.passed, true);
	});

	test('creates and approves CI remediation jobs through the HTTP API', async () => {
		const created = await request(server!.port, 'POST', '/api/agent/ci-remediation', {
			sarif: ciSarif,
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(created.status, 202);
		assert.strictEqual(created.body.jobs.length, 1);
		const id = created.body.jobs[0].id as string;
		await waitForHttpStatus(server!.port, id, 'approval_required');
		const approved = await request(server!.port, 'POST', `/api/agent/jobs/${id}/approve`);
		assert.strictEqual(approved.status, 200);
		const applied = await waitForHttpStatus(server!.port, id, 'applied');
		assert.strictEqual(applied.body.approved, true);
		const status = await request(server!.port, 'POST', '/api/agent/ci-remediation/status', { jobIds: [id] });
		assert.strictEqual(status.status, 200);
		assert.strictEqual(status.body.state, 'applied');
		assert.strictEqual(status.body.feedback.totalFindings, 1);
		assert.strictEqual(status.body.feedback.retryRecommended, 0);
		assert.match(status.body.summary, /## CI Remediation/);
	});

	test('creates and approves a CI retry through authenticated HTTP', async () => {
		let verificationCalls = 0;
		const retryManager = new AgentJobManager({
			generateFix: async () => ({ code: 'fixed' }),
			verifyFix: async () => {
				verificationCalls += 1;
				return { ran: true, passed: verificationCalls > 1, summary: verificationCalls > 1 ? 'passed' : 'failed' };
			},
			applyFix: async () => {},
		});
		const retryServer = createAgentJobHttpServer(retryManager, {
			getAuthToken: () => 'secret',
			resolveCandidateWorkspaceRoot: async candidateWorkspaceRoot => candidateWorkspaceRoot,
		});
		await retryServer.start(0);
		try {
			const created = await request(retryServer.port, 'POST', '/api/agent/ci-remediation', {
				sarif: ciSarif,
				candidateWorkspaceRoot: '/tmp/candidate',
			});
			assert.strictEqual(created.status, 202);
			const id = created.body.jobs[0].id as string;
			await waitForHttpStatus(retryServer.port, id, 'verification_failed');

			const unauthorized = await request(retryServer.port, 'POST', `/api/agent/jobs/${id}/retry`, {
				candidateWorkspaceRoot: '/tmp/candidate',
			}, '');
			assert.strictEqual(unauthorized.status, 401);
			assert.strictEqual(retryManager.listJobs().length, 1);

			const retried = await request(retryServer.port, 'POST', `/api/agent/jobs/${id}/retry`, {
				candidateWorkspaceRoot: '/tmp/candidate',
			});
			assert.strictEqual(retried.status, 202);
			assert.strictEqual(retried.body.retryOf, id);
			assert.strictEqual(retried.body.attempt, 2);
			await waitForHttpStatus(retryServer.port, retried.body.id, 'approval_required');

			const duplicate = await request(retryServer.port, 'POST', `/api/agent/jobs/${id}/retry`, {
				candidateWorkspaceRoot: '/tmp/candidate',
			});
			assert.strictEqual(duplicate.status, 409);
			const approved = await request(retryServer.port, 'POST', `/api/agent/jobs/${retried.body.id}/approve`);
			assert.strictEqual(approved.status, 200);
			await waitForHttpStatus(retryServer.port, retried.body.id, 'applied');
		} finally {
			await retryServer.stop();
		}
	});

	test('rejects malformed CI remediation input without creating jobs', async () => {
		const response = await request(server!.port, 'POST', '/api/agent/ci-remediation', {
			sarif: '{',
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(response.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only review feedback optimization through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/review-feedback', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/review-feedback', {
			lifecycle: { totalFindings: 20, dismissedFalsePositives: 6, recurring: 4, resolved: 1 },
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.4,
				falsePositiveRate: 0.5,
				anchorAccuracy: 0.6,
				averageScore: 0.4,
				cases: [{ error: 'raw benchmark error' }],
			}],
			ciFeedback: { failedFindings: 3, manualReview: 2, recoveryRate: 0.2 },
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.match(response.body.summary, /Read-only plan/);
		assert.strictEqual(response.text.includes('raw benchmark error'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/review-feedback', {
			benchmarks: [{ totalCases: 4, totalExpected: 10, recall: 2, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.8 }],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only review change simulation through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/review-change-simulator', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/review-change-simulator', {
			baseline: {
				profile: 'general',
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.7,
			},
			candidates: [{
				id: 'candidate-b',
				profile: 'security',
				model: 'model-b',
				promptVariant: 'strict-v2',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
				cases: [{ error: 'raw benchmark error' }],
				diff: 'private diff',
			}],
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.recommendedCandidateId, 'candidate-b');
		assert.match(response.body.summary, /Read-only simulation/);
		assert.strictEqual(response.text.includes('raw benchmark error'), false);
		assert.strictEqual(response.text.includes('private diff'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/review-change-simulator', {
			baseline: { totalCases: 4, totalExpected: 10, recall: 0.8, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.7 },
			candidates: [{ id: 'candidate-b', totalCases: 4, totalExpected: 10, recall: 2, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.8 }],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only rollout planning through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/review-rollout', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/review-rollout', {
			baseline: {
				profile: 'general',
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.7,
			},
			candidates: [{
				id: 'candidate-b',
				profile: 'security',
				model: 'model-b',
				promptVariant: 'strict-v2',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
				cases: [{ error: 'raw benchmark error' }],
				diff: 'private diff',
			}],
			candidateId: 'candidate-b',
			rollout: { sampleSize: 6, canaryPercent: 20, schedule: { intervalMinutes: 30, maxRuns: 4 } },
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.candidateId, 'candidate-b');
		assert.strictEqual(response.body.canary.schedule.mode, 'dry_run');
		assert.strictEqual(response.body.approval.liveProviderRun, false);
		assert.match(response.body.summary, /Read-only rollout plan/);
		assert.strictEqual(response.text.includes('raw benchmark error'), false);
		assert.strictEqual(response.text.includes('private diff'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/review-rollout', {
			baseline: { totalCases: 4, totalExpected: 10, recall: 0.8, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.7 },
			candidates: [{ id: 'candidate-b', totalCases: 4, totalExpected: 10, recall: 0.85, falsePositiveRate: 0.05, anchorAccuracy: 0.95, averageScore: 0.9 }],
			rollout: { sampleSize: 2 },
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only safety governance through authenticated HTTP', async () => {
		const job = manager.createJob(
			{ id: 'ci-safety-apply', message: 'private safety finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, job.id, 'approval_required');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/safety-governor', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/safety-governor', {
			actions: [{ id: 'apply-safety', type: 'apply', job_id: job.id, message: 'raw-action-secret' }],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.actions[0].decision, 'allow_with_approval');
		assert.strictEqual(response.body.actions[0].validation, 'explicit_approval');
		assert.deepStrictEqual(response.body.actions[0].usage, { attempts: 1, applied: 0, maxApplied: 1 });
		assert.strictEqual(response.body.approval.retry, false);
		assert.strictEqual(response.body.approval.apply, false);
		assert.match(response.body.summary, /Read-only safety governance/);
		assert.strictEqual(manager.listJobs().length, 1);
		assert.strictEqual(manager.getJob(job.id).status, 'approval_required');
		for (const secret of ['private safety finding', 'src/private.ts', 'raw-action-secret', 'raw-sarif-secret']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/safety-governor', {
			actions: [
				{ id: 'duplicate', type: 'retry', jobId: job.id },
				{ id: 'duplicate', type: 'retry', jobId: job.id },
			],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 1);
	});

	test('exposes read-only evidence graph through authenticated HTTP', async () => {
		const job = manager.createJob(
			{ id: 'ci-evidence', message: 'private evidence finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, job.id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${job.id}/approve`);
		await waitForHttpStatus(server!.port, job.id, 'applied');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/evidence-graph', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/evidence-graph', {
			rollouts: [{
				run_id: 'run-evidence',
				job_id: job.id,
				finding_id: 'ci-evidence',
				candidate_id: 'candidate-a',
				status: 'completed',
				decision: 'promote',
				sample_size: 5,
				total_expected: 10,
				cases: [{ error: 'raw-evidence-case' }],
			}],
			knowledge: [{
				id: 'rec-evidence',
				pattern_id: 'ci-evidence',
				finding_ids: ['ci-evidence'],
				job_ids: [job.id],
				kind: 'rule',
				validation: 'benchmark',
				status: 'approval_required',
				title: 'raw-evidence-title',
			}],
			sarif: 'raw-evidence-sarif',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.metrics.nodes, 5);
		assert.strictEqual(response.body.metrics.edges, 6);
		assert.strictEqual(response.body.metrics.reviews, 1);
		assert.strictEqual(response.body.metrics.remediations, 1);
		assert.strictEqual(response.body.metrics.verifications, 1);
		assert.strictEqual(response.body.metrics.rollouts, 1);
		assert.strictEqual(response.body.metrics.knowledge, 1);
		assert.deepStrictEqual(response.body.nodes.map((node: any) => node.id), [
			'review-ci-evidence',
			`remediation-${job.id}`,
			`verification-${job.id}`,
			'rollout-run-evidence',
			'knowledge-rec-evidence',
		]);
		assert.strictEqual(response.body.approval.rollout, false);
		assert.strictEqual(response.body.approval.knowledgeChange, false);
		assert.match(response.body.summary, /Read-only evidence graph/);
		assert.strictEqual(manager.getJob(job.id).status, 'applied');
		for (const secret of ['private evidence finding', 'src/private.ts', 'raw-evidence-case', 'raw-evidence-title', 'raw-evidence-sarif']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/evidence-graph', {
			knowledge: [
				{ id: 'duplicate', kind: 'knowledge', validation: 'benchmark' },
				{ id: 'duplicate', kind: 'knowledge', validation: 'benchmark' },
			],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.getJob(job.id).status, 'applied');
	});

	test('exposes read-only decision audit through authenticated HTTP', async () => {
		const appliedJob = manager.createJob(
			{ id: 'ci-audit-applied', message: 'private audit applied finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, appliedJob.id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${appliedJob.id}/approve`);
		await waitForHttpStatus(server!.port, appliedJob.id, 'applied');
		const approvalJob = manager.createJob(
			{ id: 'ci-audit-approval', message: 'private audit approval finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, approvalJob.id, 'approval_required');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/decision-audit', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/decision-audit', {
			actions: [
				{ id: 'apply-ready', type: 'apply', job_id: approvalJob.id },
				{ id: 'apply-blocked', type: 'apply', job_id: appliedJob.id },
			],
			rollouts: [{
				run_id: 'run-audit',
				job_id: appliedJob.id,
				finding_id: appliedJob.finding.id,
				candidate_id: 'candidate-a',
				status: 'completed',
				decision: 'promote',
				sample_size: 5,
				total_expected: 10,
				cases: [{ error: 'raw-audit-case' }],
			}],
			knowledge: [{
				id: 'rec-audit',
				pattern_id: appliedJob.finding.id,
				finding_ids: [appliedJob.finding.id],
				job_ids: [appliedJob.id],
				kind: 'rule',
				validation: 'manual_review',
				status: 'none',
				title: 'raw-audit-title',
			}],
			sarif: 'raw-audit-sarif',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'manual_review');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.metrics.totalActions, 2);
		assert.strictEqual(response.body.metrics.allowWithApproval, 1);
		assert.strictEqual(response.body.metrics.blockedActions, 1);
		assert.strictEqual(response.body.metrics.totalNodes, 8);
		assert.deepStrictEqual(response.body.actions.map((action: any) => action.reasonCategory), ['apply_ready', 'apply_blocked']);
		assert.ok(response.body.manualReview.length > 0);
		assert.strictEqual(response.body.evidence.length, 5);
		assert.strictEqual(response.body.approval.rollout, false);
		assert.strictEqual(response.body.approval.knowledgeChange, false);
		assert.match(response.body.summary, /Read-only decision audit/);
		assert.strictEqual(manager.getJob(approvalJob.id).status, 'approval_required');
		assert.strictEqual(manager.getJob(appliedJob.id).status, 'applied');
		for (const secret of ['private audit applied finding', 'private audit approval finding', 'src/private.ts', 'raw-audit-case', 'raw-audit-title', 'raw-audit-sarif', 'Pre-apply verification passed']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/decision-audit', {
			actions: [
				{ id: 'duplicate', type: 'retry', jobId: approvalJob.id },
				{ id: 'duplicate', type: 'retry', jobId: approvalJob.id },
			],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.getJob(approvalJob.id).status, 'approval_required');
	});

	test('exposes read-only remediation playbook through authenticated HTTP', async () => {
		const appliedJob = manager.createJob(
			{ id: 'ci-playbook-applied', message: 'private playbook applied finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, appliedJob.id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${appliedJob.id}/approve`);
		await waitForHttpStatus(server!.port, appliedJob.id, 'applied');
		const approvalJob = manager.createJob(
			{ id: 'ci-playbook-approval', message: 'private playbook approval finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, approvalJob.id, 'approval_required');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/remediation-playbook', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/remediation-playbook', {
			job_ids: [appliedJob.id, approvalJob.id],
			evaluate_rollout: true,
			sarif: 'raw-playbook-sarif',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'manual_review');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.evaluateRollout, true);
		assert.strictEqual(response.body.metrics.totalPatterns, 2);
		assert.strictEqual(response.body.metrics.totalSteps, 3);
		assert.strictEqual(response.body.metrics.verify, 2);
		assert.strictEqual(response.body.metrics.rollout, 1);
		assert.strictEqual(response.body.metrics.manualReview, 1);
		assert.ok(response.body.steps.some((step: any) => step.type === 'rollout' && step.dependsOn.length === 1));
		assert.ok(response.body.steps.every((step: any) => step.approvalRequired === true));
		assert.strictEqual(response.body.approval.retry, false);
		assert.strictEqual(response.body.approval.rollout, false);
		assert.match(response.body.summary, /Read-only remediation playbook/);
		assert.strictEqual(manager.getJob(appliedJob.id).status, 'applied');
		assert.strictEqual(manager.getJob(approvalJob.id).status, 'approval_required');
		for (const secret of ['private playbook applied finding', 'private playbook approval finding', 'src/private.ts', 'raw-playbook-sarif']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/remediation-playbook', {
			job_ids: [appliedJob.id, appliedJob.id],
		});
		assert.strictEqual(invalid.status, 400);
		const invalidRollout = await request(server!.port, 'POST', '/api/agent/remediation-playbook', {
			evaluate_rollout: 'yes',
		});
		assert.strictEqual(invalidRollout.status, 400);
	});

	test('exposes read-only remediation risk scoring through authenticated HTTP', async () => {
		const appliedJob = manager.createJob(
			{ id: 'ci-risk-applied', message: 'private risk applied finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, appliedJob.id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${appliedJob.id}/approve`);
		await waitForHttpStatus(server!.port, appliedJob.id, 'applied');
		const approvalJob = manager.createJob(
			{ id: 'ci-risk-approval', message: 'private risk approval finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, approvalJob.id, 'approval_required');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/remediation-risk', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/remediation-risk', {
			job_ids: [appliedJob.id, approvalJob.id],
			evaluate_rollout: true,
			sarif: 'raw-risk-sarif',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'manual_review');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.metrics.totalPatterns, 5);
		assert.strictEqual(response.body.metrics.totalItems, 5);
		assert.strictEqual(response.body.items.length, 5);
		assert.ok(response.body.items.some((item: any) => item.kind === 'finding'));
		assert.ok(response.body.items.some((item: any) => item.kind === 'playbook' && item.playbookId));
		assert.ok(response.body.items.every((item: any, index: number) => index === 0 || response.body.items[index - 1].score >= item.score));
		assert.ok(response.body.metrics.manualReview > 0);
		assert.strictEqual(response.body.approval.retry, false);
		assert.strictEqual(response.body.approval.rollout, false);
		assert.match(response.body.summary, /Read-only risk scoring/);
		assert.strictEqual(manager.getJob(appliedJob.id).status, 'applied');
		assert.strictEqual(manager.getJob(approvalJob.id).status, 'approval_required');
		for (const secret of ['private risk applied finding', 'private risk approval finding', 'src/private.ts', 'raw-risk-sarif']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/remediation-risk', {
			job_ids: [appliedJob.id, appliedJob.id],
		});
		assert.strictEqual(invalid.status, 400);
		const invalidRollout = await request(server!.port, 'POST', '/api/agent/remediation-risk', {
			evaluate_rollout: 'yes',
		});
		assert.strictEqual(invalidRollout.status, 400);
	});

	test('exposes read-only remediation portfolio planning through authenticated HTTP', async () => {
		const appliedJob = manager.createJob(
			{ id: 'ci-portfolio-applied', message: 'private portfolio applied finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, appliedJob.id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${appliedJob.id}/approve`);
		await waitForHttpStatus(server!.port, appliedJob.id, 'applied');
		const approvalJob = manager.createJob(
			{ id: 'ci-portfolio-approval', message: 'private portfolio approval finding', file: 'src/private.ts' },
			{ candidateWorkspaceRoot: '/tmp/candidate' },
		);
		await waitForHttpStatus(server!.port, approvalJob.id, 'approval_required');
		const unauthorized = await request(server!.port, 'POST', '/api/agent/remediation-portfolio', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/remediation-portfolio', {
			job_ids: [appliedJob.id, approvalJob.id],
			evaluate_rollout: true,
			sarif: 'raw-portfolio-sarif',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'manual_review');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.metrics.totalCandidates, 3);
		assert.strictEqual(response.body.metrics.selected, 2);
		assert.strictEqual(response.body.selections.length, 2);
		assert.strictEqual(response.body.manualReview.length, 1);
		assert.strictEqual(response.body.blocked.length, 0);
		assert.strictEqual(response.body.metrics.budget.runs.limit, 3);
		assert.strictEqual(response.body.metrics.budget.jobs.limit, 1);
		const selectedIds = new Set(response.body.selections.map((item: any) => item.id));
		assert.ok(response.body.selections.every((item: any) => item.dependencies.every((dependency: string) => selectedIds.has(dependency))));
		assert.strictEqual(response.body.approval.retry, false);
		assert.strictEqual(response.body.approval.rollout, false);
		assert.match(response.body.summary, /Read-only portfolio planning/);
		assert.strictEqual(manager.getJob(appliedJob.id).status, 'applied');
		assert.strictEqual(manager.getJob(approvalJob.id).status, 'approval_required');
		for (const secret of ['private portfolio applied finding', 'private portfolio approval finding', 'src/private.ts', 'raw-portfolio-sarif']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/remediation-portfolio', {
			job_ids: [appliedJob.id, appliedJob.id],
		});
		assert.strictEqual(invalid.status, 400);
		const invalidRollout = await request(server!.port, 'POST', '/api/agent/remediation-portfolio', {
			evaluate_rollout: 'yes',
		});
		assert.strictEqual(invalidRollout.status, 400);
	});

	test('exposes read-only outcome knowledge loop through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/outcome-knowledge-loop', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/outcome-knowledge-loop', {
			outcome_patterns: [{
				failure_stage: 'generate',
				outcomes: 4,
				recovered: 1,
				finding_ids: ['ci-one', 'ci-two'],
				job_ids: ['job-one', 'job-two'],
				file_glob: 'src/**',
				category: 'security',
				test_first_complete: 1,
				test_first_incomplete: 2,
				post_apply_passed: 1,
				post_apply_failed: 1,
				message: 'private finding text',
				verification: { summary: 'raw verification secret' },
			}],
			existing_knowledge_ids: [],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.validation, 'benchmark_and_manual_review');
		assert.strictEqual(response.body.outcomes[0].id, 'outcome-generate');
		assert.strictEqual(response.body.outcomes[0].total, 4);
		assert.deepStrictEqual(response.body.outcomes[0].findingIds, ['ci-one', 'ci-two']);
		assert.deepStrictEqual(response.body.outcomes[0].jobIds, ['job-one', 'job-two']);
		assert.strictEqual(response.body.outcomeMetrics.recoveryRate, 0.25);
		assert.ok(response.body.recommendations.some((item: any) => item.id === 'recurring-outcome-generate'));
		assert.strictEqual(response.body.approval.knowledgeBaseChange, false);
		assert.strictEqual(response.body.approval.rulesChange, false);
		assert.strictEqual(response.body.approval.retry, false);
		assert.match(response.body.summary, /Read-only outcome knowledge loop/);
		for (const secret of ['private finding text', 'raw verification secret', 'raw-sarif-secret']) {
			assert.strictEqual(response.text.includes(secret), false);
		}
		const invalid = await request(server!.port, 'POST', '/api/agent/outcome-knowledge-loop', {
			outcomes: [
				{ id: 'duplicate', total: 3, recurring: 3 },
				{ id: 'duplicate', total: 3, recurring: 3 },
			],
		});
		assert.strictEqual(invalid.status, 400);
	});

	test('exposes read-only knowledge steward planning through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/knowledge-steward', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/knowledge-steward', {
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.8,
				cases: [{ error: 'raw benchmark error' }],
			}],
			patterns: [{
				id: 'sql-migration',
				fileGlob: '**/*.sql',
				category: 'security',
				total: 10,
				recurring: 4,
				resolved: 1,
				message: 'private review text',
				diff: 'private diff',
			}],
			existingKnowledgeIds: [],
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.validation, 'benchmark');
		assert.strictEqual(response.body.recommendations[0].kind, 'rule');
		assert.strictEqual(response.body.approval.knowledgeBaseChange, false);
		assert.strictEqual(response.body.approval.rulesChange, false);
		assert.match(response.body.summary, /Read-only knowledge plan/);
		assert.strictEqual(response.text.includes('private review text'), false);
		assert.strictEqual(response.text.includes('private diff'), false);
		assert.strictEqual(response.text.includes('raw benchmark error'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/knowledge-steward', {
			patterns: [{ id: 'sql-migration', total: 10, recurring: 11 }],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only rollout evaluation through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/review-rollout-evaluation', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/review-rollout-evaluation', {
			baseline: {
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.7,
				cases: [{ error: 'raw-benchmark-error' }],
			},
			candidate: {
				id: 'candidate-b',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
				diff: 'private-candidate-diff',
			},
			evaluation: {
				run_id: 'run-http',
				job_id: 'job-http',
				finding_id: 'ci-job-http',
				status: 'completed',
				sample_size: 5,
				total_expected: 10,
				recall: 0.86,
				false_positive_rate: 0.04,
				anchor_accuracy: 0.94,
				average_score: 0.92,
				cases: [{ error: 'raw-evaluation-error' }],
			},
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.decision, 'promote');
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.runId, 'run-http');
		assert.strictEqual(response.body.approval.promote, false);
		assert.strictEqual(response.body.approval.rollback, false);
		assert.match(response.body.summary, /Read-only rollout evaluation/);
		assert.strictEqual(response.text.includes('raw-benchmark-error'), false);
		assert.strictEqual(response.text.includes('private-candidate-diff'), false);
		assert.strictEqual(response.text.includes('raw-evaluation-error'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/review-rollout-evaluation', {
			baseline: { totalCases: 4, totalExpected: 10, recall: 0.8, falsePositiveRate: 0.1, anchorAccuracy: 0.9, averageScore: 0.7 },
			candidate: { id: 'candidate-b', totalCases: 4, totalExpected: 10, recall: 0.85, falsePositiveRate: 0.05, anchorAccuracy: 0.95, averageScore: 0.9 },
			evaluation: { runId: 'run-http', status: 'completed', sampleSize: 0, totalExpected: 10, recall: 0.86, falsePositiveRate: 0.04, anchorAccuracy: 0.94, averageScore: 0.92 },
		});
		assert.strictEqual(invalid.status, 400);
	});

	test('exposes read-only review-loop orchestration through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/review-loop', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/review-loop', {
			benchmarks: [{
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.8,
				cases: [{ error: 'raw benchmark error' }],
			}],
			baseline: {
				profile: 'general',
				model: 'model-a',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.8,
				falsePositiveRate: 0.1,
				anchorAccuracy: 0.9,
				averageScore: 0.7,
			},
			candidates: [{
				id: 'candidate-b',
				profile: 'security',
				model: 'model-b',
				promptVariant: 'strict-v2',
				totalCases: 4,
				totalExpected: 10,
				recall: 0.85,
				falsePositiveRate: 0.05,
				anchorAccuracy: 0.95,
				averageScore: 0.9,
				diff: 'private diff',
			}],
			patterns: [{ id: 'sql-migration', fileGlob: '**/*.sql', total: 10, recurring: 4, resolved: 1, message: 'private review text' }],
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.stages.length, 4);
		assert.strictEqual(response.body.approval.providerCalls, false);
		assert.strictEqual(response.body.approval.jobCreation, false);
		assert.match(response.body.summary, /Read-only orchestration plan/);
		assert.strictEqual(response.text.includes('raw benchmark error'), false);
		assert.strictEqual(response.text.includes('private diff'), false);
		assert.strictEqual(response.text.includes('private review text'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/review-loop', {
			candidates: [{ id: 'candidate-b', totalCases: 4, totalExpected: 10, recall: 0.85, falsePositiveRate: 0.05, anchorAccuracy: 0.95, averageScore: 0.9 }],
		});
		assert.strictEqual(invalid.status, 400);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes read-only remediation outcome learning through authenticated HTTP', async () => {
		const created = await request(server!.port, 'POST', '/api/agent/ci-remediation', {
			sarif: ciSarif,
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(created.status, 202);
		const id = created.body.jobs[0].id as string;
		await waitForHttpStatus(server!.port, id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${id}/approve`);
		await waitForHttpStatus(server!.port, id, 'applied');

		const unauthorized = await request(server!.port, 'POST', '/api/agent/remediation-outcome-learner', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/remediation-outcome-learner', {
			jobIds: [id],
			sarif: 'raw-sarif-secret',
			jobs: [{ id, fix: { code: 'generated-fix-secret' } }],
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'monitor');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.metrics.totalJobs, 1);
		assert.strictEqual(response.body.findings[0].outcome, 'applied');
		assert.strictEqual(response.body.approval.retry, false);
		assert.strictEqual(response.body.approval.testFirst, false);
		assert.match(response.body.summary, /Read-only outcome learning/);
		assert.strictEqual(response.text.includes('raw-sarif-secret'), false);
		assert.strictEqual(response.text.includes('generated-fix-secret'), false);
		assert.strictEqual(response.text.includes('SQL injection'), false);
		assert.strictEqual(response.text.includes('src/db.ts'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/remediation-outcome-learner', { jobIds: [id, id] });
		assert.strictEqual(invalid.status, 400);
	});

	test('exposes read-only remediation workflow orchestration through authenticated HTTP', async () => {
		const created = await request(server!.port, 'POST', '/api/agent/ci-remediation', {
			sarif: ciSarif,
			candidateWorkspaceRoot: '/tmp/candidate',
		});
		assert.strictEqual(created.status, 202);
		const id = created.body.jobs[0].id as string;
		await waitForHttpStatus(server!.port, id, 'approval_required');
		await request(server!.port, 'POST', `/api/agent/jobs/${id}/approve`);
		await waitForHttpStatus(server!.port, id, 'applied');

		const unauthorized = await request(server!.port, 'POST', '/api/agent/remediation-workflow', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/remediation-workflow', {
			jobIds: [id],
			evaluateRollout: true,
			sarif: 'raw-sarif-secret',
			jobs: [{ id, fix: { code: 'generated-fix-secret' } }],
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'approval_required');
		assert.strictEqual(response.body.dryRun, true);
		assert.strictEqual(response.body.stages.length, 4);
		assert.strictEqual(response.body.stages[3].status, 'approval_required');
		assert.strictEqual(response.body.approval.jobCreation, false);
		assert.strictEqual(response.body.approval.retry, false);
		assert.match(response.body.summary, /Read-only orchestration plan/);
		assert.strictEqual(response.text.includes('raw-sarif-secret'), false);
		assert.strictEqual(response.text.includes('generated-fix-secret'), false);
		assert.strictEqual(response.text.includes('SQL injection'), false);
		const invalid = await request(server!.port, 'POST', '/api/agent/remediation-workflow', { jobIds: [id, id] });
		assert.strictEqual(invalid.status, 400);
	});

	test('exposes read-only regression triage through authenticated HTTP', async () => {
		const unauthorized = await request(server!.port, 'POST', '/api/agent/regression-triage', {}, '');
		assert.strictEqual(unauthorized.status, 401);
		const response = await request(server!.port, 'POST', '/api/agent/regression-triage', {
			trend: {
				repo: 'repo-a',
				branch: 'main',
				currentScore: 50,
				baselineAverage: 100,
				dropPercent: 50,
				thresholdPercent: 20,
			},
		});
		assert.strictEqual(response.status, 200);
		assert.strictEqual(response.body.status, 'manual_review');
		assert.strictEqual(response.body.trendRegression, true);
		assert.match(response.body.summary, /## Agentic Regression Triage/);
		assert.strictEqual(manager.listJobs().length, 0);
	});

	test('exposes observability JSON and an HTML dashboard', async () => {
		evaluationRuns = [{
			model: 'model-a',
			totalCases: 1,
			totalExpected: 1,
			totalMatched: 1,
			totalDurationMs: 1000,
			cases: [{ totalActual: 1, anchored: 1, falsePositives: 0, score: 1, durationMs: 1000 }],
		}];
		const json = await request(server!.port, 'GET', '/api/agent/observability');
		assert.strictEqual(json.status, 200);
		assert.strictEqual(json.body.evaluation.totalRuns, 1);
		assert.strictEqual(json.body.evaluation.recall, 1);

		const dashboard = await request(server!.port, 'GET', '/api/agent/observability/dashboard');
		assert.strictEqual(dashboard.status, 200);
		assert.match(dashboard.contentType ?? '', /text\/html/);
		assert.match(dashboard.text, /Agent Observability/);
	});

	test('returns not found for an unknown job', async () => {
		const response = await request(server!.port, 'GET', '/api/agent/jobs/missing');
		assert.strictEqual(response.status, 404);
	});
});
