import * as assert from 'assert';
import type { AgentJob, AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import { registerSafetyGovernorTools, safetyActionSchema } from '../mcp/tools/safetyGovernorTools';

type Handler = (args?: any) => Promise<any>;

function createServer(): { tools: Map<string, Handler>; server: any } {
	const tools = new Map<string, Handler>();
	const server = {
		registerTool(name: string, _config: unknown, handler: Handler): void {
			tools.set(name, handler);
		},
	};
	return { tools, server };
}

function makeJob(id: string, status: AgentJobStatus, findingId = 'ci-safety'): AgentJob {
	return {
		id,
		finding: { id: findingId, message: 'private finding text', file: 'src/private.ts', line: 2 },
		status,
		steps: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		verification: { ran: true, passed: status !== 'verification_failed', summary: 'raw-verification-secret' },
		fix: { code: 'generated-fix-secret' },
		error: 'raw-runtime-secret',
	};
}

function managerFor(job: AgentJob): AgentJobManager {
	return {
		listJobs: () => [job],
		getJob: (id: string) => {
			if (id !== job.id) {
				throw new Error(`Unknown job ${id}`);
			}
			return job;
		},
	} as unknown as AgentJobManager;
}

suite('MCP Safety Governor Tool Test Suite', () => {
	test('returns bounded retry decisions from action references without raw content', async () => {
		const job = makeJob('job-retry', 'verification_failed');
		const { tools, server } = createServer();
		registerSafetyGovernorTools(server, managerFor(job));
		assert.deepStrictEqual([...tools.keys()], ['govern_review_safety']);
		const result = await tools.get('govern_review_safety')!({
			actions: [{ id: 'retry-1', type: 'retry', job_id: job.id, message: 'raw-action-secret' }],
			sarif: 'raw-sarif-secret',
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.status, 'approval_required');
		assert.strictEqual(body.dryRun, true);
		assert.strictEqual(body.actions[0].decision, 'allow_with_approval');
		assert.deepStrictEqual(body.actions[0].usage, { attempts: 1, maxAttempts: 2 });
		assert.strictEqual(body.approval.retry, false);
		assert.strictEqual(body.approval.apply, false);
		assert.match(body.summary, /Read-only safety governance/);
		for (const secret of ['private finding text', 'src/private.ts', 'raw-verification-secret', 'generated-fix-secret', 'raw-runtime-secret', 'raw-sarif-secret', 'raw-action-secret']) {
			assert.strictEqual(result.content[0].text.includes(secret), false);
		}
	});

	test('accepts aggregate rollout aliases and validates action requests', async () => {
		const job = makeJob('job-applied', 'applied');
		job.postApplyVerification = { ran: true, passed: true, summary: 'raw-post-apply-secret' };
		const { tools, server } = createServer();
		registerSafetyGovernorTools(server, managerFor(job));
		const result = await tools.get('govern_review_safety')!({
			actions: [{
				id: 'rollout-1',
				type: 'rollout',
				job_id: job.id,
				rollout: {
					baseline: {
						totalCases: 4,
						totalExpected: 10,
						recall: 0.8,
						falsePositiveRate: 0.1,
						anchorAccuracy: 0.9,
						averageScore: 0.7,
					},
					candidate: {
						id: 'candidate-a',
						totalCases: 4,
						totalExpected: 10,
						recall: 0.85,
						falsePositiveRate: 0.05,
						anchorAccuracy: 0.95,
						averageScore: 0.9,
					},
					rollout: { sampleSize: 5, schedule: { maxRuns: 3 } },
					evaluation: {
						run_id: 'run-1',
						job_id: job.id,
						finding_id: job.finding.id,
						status: 'completed',
						sample_size: 5,
						total_expected: 10,
						recall: 0.88,
						false_positive_rate: 0.04,
						anchor_accuracy: 0.94,
						average_score: 0.9,
					},
				},
				usage: { runs_completed: 0 },
			}],
		});
		assert.strictEqual(result.isError, undefined);
		const body = JSON.parse(result.content[0].text);
		assert.strictEqual(body.actions[0].decision, 'allow_with_approval');
		assert.strictEqual(body.actions[0].runId, 'run-1');
		assert.strictEqual(body.actions[0].candidateId, 'candidate-a');
		assert.deepStrictEqual(body.actions[0].usage, {
			runsCompleted: 0,
			maxRuns: 3,
			canarySamples: 5,
			maxCanarySamples: 5,
		});

		const invalid = await tools.get('govern_review_safety')!({ actions: [{ type: 'retry' }] });
		assert.strictEqual(invalid.isError, true);
		assert.throws(() => safetyActionSchema.parse({ id: 'bad', type: 'unknown' }));
	});

	test('reports an unconfigured job runtime', async () => {
		const { tools, server } = createServer();
		registerSafetyGovernorTools(server, undefined);
		const result = await tools.get('govern_review_safety')!({});
		assert.strictEqual(result.isError, true);
		assert.match(result.content[0].text, /not configured/);
	});
});
