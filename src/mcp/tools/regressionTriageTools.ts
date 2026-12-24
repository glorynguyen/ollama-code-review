import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import {
	formatRegressionTriageSummary,
	REGRESSION_TRIAGE_MAX_JOBS,
} from '../../core/regressionTriage';
import { getRegressionTriagePlan } from '../../agent/regressionTriage';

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

export function registerRegressionTriageTools(
	server: McpServer,
	manager: AgentJobManager | undefined,
): void {
	server.registerTool(
		'get_regression_triage',
		{
			description: 'Build a read-only agentic regression triage plan from CI job history and optional aggregate review-trend evidence. Returns hypotheses, bounded actions, and recommended tools without AI calls, command execution, or file changes.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(REGRESSION_TRIAGE_MAX_JOBS).optional().describe('Optional CI job IDs; their finding history is included. Omit to use the latest bounded CI history.'),
				trend: trendSchema.optional().describe('Optional aggregate trend evidence from F-039. Never include review text, findings, diffs, fixes, or raw verification output.'),
			},
		},
		async ({ job_ids, trend }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const plan = getRegressionTriagePlan(manager, { jobIds: job_ids, trend });
				return jsonResult({ ...plan, summary: formatRegressionTriageSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
