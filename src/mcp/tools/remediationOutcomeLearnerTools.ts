import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import {
	formatRemediationOutcomeLearningSummary,
	REMEDIATION_OUTCOME_MAX_JOBS,
} from '../../core/remediationOutcomeLearner';
import { getRemediationOutcomeLearning } from '../../agent/remediationOutcomeLearner';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerRemediationOutcomeLearnerTools(server: McpServer, manager: AgentJobManager | undefined): void {
	server.registerTool(
		'learn_remediation_outcomes',
		{
			description: 'Learn read-only remediation recommendations from bounded CI/test-first job history, including failure stages, retry eligibility, recovery, red/green test-first evidence, and post-apply verification. Accepts job IDs only; returns stable IDs and aggregate patterns, never raw SARIF, fixes, findings, verification output, or complete jobs. Does not create jobs, retry, apply, push, or deploy.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(REMEDIATION_OUTCOME_MAX_JOBS).optional().describe('Optional CI or test-first job IDs; their bounded finding history is loaded through the job manager. Omit to use the latest bounded history.'),
			},
		},
		async ({ job_ids }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const plan = getRemediationOutcomeLearning(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
				});
				return jsonResult({ ...plan, summary: formatRemediationOutcomeLearningSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
