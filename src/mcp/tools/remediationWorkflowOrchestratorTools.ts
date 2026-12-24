import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import {
	formatRemediationWorkflowOrchestrationSummary,
	REMEDIATION_WORKFLOW_MAX_JOBS,
} from '../../core/remediationWorkflowOrchestrator';
import { getRemediationWorkflowOrchestration } from '../../agent/remediationWorkflowOrchestrator';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const trendSchema = z.object({
	repo: z.string().min(1),
	branch: z.string().min(1),
	currentScore: z.number(),
	baselineAverage: z.number(),
	dropPercent: z.number(),
	thresholdPercent: z.number().nonnegative().optional(),
	windowDays: z.number().positive().optional(),
	sampleSize: z.number().int().positive().optional(),
});

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerRemediationWorkflowOrchestratorTools(
	server: McpServer,
	manager: AgentJobManager | undefined,
): void {
	server.registerTool(
		'orchestrate_remediation_workflow',
		{
			description: 'Build a read-only remediation workflow plan from bounded CI/test-first job history, optional aggregate trend evidence, and verification-gated rollout evaluation. Accepts job IDs only, never SARIF, fixes, findings, or raw verification output; does not create jobs, retry, apply, push, or deploy.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(REMEDIATION_WORKFLOW_MAX_JOBS).optional().describe('Optional CI or test-first job IDs; their bounded finding history is included. Omit to use the latest bounded workflow history.'),
				trend: trendSchema.optional().describe('Optional aggregate F-039 trend evidence. Never include review text, findings, diffs, or raw verification output.'),
				evaluate_rollout: z.boolean().optional().describe('Request a read-only rollout-evaluation stage after verified remediation. No rollout is executed.'),
			},
		},
		async ({ job_ids, trend, evaluate_rollout }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const plan = getRemediationWorkflowOrchestration(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
					...(trend ? { trend } : {}),
					...(evaluate_rollout !== undefined ? { evaluateRollout: evaluate_rollout } : {}),
				});
				return jsonResult({ ...plan, summary: formatRemediationWorkflowOrchestrationSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
