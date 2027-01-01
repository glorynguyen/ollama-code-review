import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import { getDecisionAudit } from '../../agent/decisionAudit';
import { formatDecisionAuditSummary } from '../../core/decisionAudit';
import { SAFETY_GOVERNOR_MAX_ACTIONS, SAFETY_GOVERNOR_MAX_JOBS } from '../../core/safetyGovernor';
import { EVIDENCE_GRAPH_MAX_KNOWLEDGE, EVIDENCE_GRAPH_MAX_ROLLOUTS } from '../../core/evidenceGraph';
import { safetyActionSchema } from './safetyGovernorTools';
import { evidenceKnowledgeSchema, evidenceRolloutSchema } from './evidenceGraphTools';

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

export function registerDecisionAuditTools(server: McpServer, manager: AgentJobManager | undefined): void {
	server.registerTool(
		'audit_review_decisions',
		{
			description: 'Build a read-only aggregate audit of F-072 safety decisions and F-073 evidence graphs: action decisions, approval/dependency bottlenecks, manual-review categories, and evidence summaries. Accepts bounded job IDs and stable aggregate action/rollout/knowledge DTOs only; never returns raw jobs, findings, fixes, verification output, raw reasons, or review content and never executes actions.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(SAFETY_GOVERNOR_MAX_JOBS).optional().describe('Optional bounded CI/test-first job IDs shared by the safety and evidence adapters.'),
				actions: z.array(safetyActionSchema).max(SAFETY_GOVERNOR_MAX_ACTIONS).optional().describe('Bounded stable F-072 action requests.'),
				rollouts: z.array(evidenceRolloutSchema).max(EVIDENCE_GRAPH_MAX_ROLLOUTS).optional().describe('Bounded aggregate F-073 rollout signals.'),
				knowledge: z.array(evidenceKnowledgeSchema).max(EVIDENCE_GRAPH_MAX_KNOWLEDGE).optional().describe('Bounded aggregate F-073 knowledge signals.'),
			},
		},
		async ({ job_ids, actions, rollouts, knowledge }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const parsedActions = actions?.map(action => safetyActionSchema.parse(action));
				const parsedRollouts = rollouts?.map(rollout => evidenceRolloutSchema.parse(rollout));
				const parsedKnowledge = knowledge?.map(item => evidenceKnowledgeSchema.parse(item));
				const plan = getDecisionAudit(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
					...(parsedActions ? { actions: parsedActions } : {}),
					...(parsedRollouts ? { rollouts: parsedRollouts } : {}),
					...(parsedKnowledge ? { knowledge: parsedKnowledge } : {}),
				});
				return jsonResult({ ...plan, summary: formatDecisionAuditSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
