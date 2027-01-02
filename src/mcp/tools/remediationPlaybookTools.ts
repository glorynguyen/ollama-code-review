import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import { getRemediationPlaybook } from '../../agent/remediationPlaybook';
import {
	REMEDIATION_PLAYBOOK_MAX_JOBS,
	formatRemediationPlaybookSummary,
} from '../../core/remediationPlaybook';
import { REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS } from '../../core/reviewOutcomeKnowledgeLoop';
import { reviewOutcomeKnowledgePatternSchema } from './reviewOutcomeKnowledgeLoopTools';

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

export function registerRemediationPlaybookTools(server: McpServer, manager: AgentJobManager | undefined): void {
	server.registerTool(
		'plan_remediation_playbook',
		{
			description: 'Build a read-only bounded remediation playbook from stable job/finding references and aggregate F-070/F-071 outcome patterns. Proposes at most five test-first, verify, retry, apply, or rollout-evaluation steps with dependencies, validation, and explicit approval boundaries; never accepts raw jobs, SARIF, findings, fixes, verification output, or review content and never executes actions.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(REMEDIATION_PLAYBOOK_MAX_JOBS).optional().describe('Optional bounded CI/test-first job IDs used to derive F-070 patterns and verified-applied rollout evidence.'),
				outcomes: z.array(reviewOutcomeKnowledgePatternSchema).max(REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS).optional().describe('Aggregate F-070/F-071 outcome patterns; accepts failureStage/outcomes/recovered or id/total/recurring/resolved shapes.'),
				patterns: z.array(reviewOutcomeKnowledgePatternSchema).max(REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS).optional().describe('Alias for outcomes; provide only one of outcomes or patterns.'),
				evaluate_rollout: z.boolean().optional().describe('Include rollout-evaluation steps only when verified-applied evidence is available; never executes a rollout.'),
			},
		},
		async ({ job_ids, outcomes, patterns, evaluate_rollout }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				if (outcomes && patterns) {
					throw new Error('Provide only one of outcomes or patterns.');
				}
				const rawOutcomes = outcomes ?? patterns;
				const parsedOutcomes = rawOutcomes?.map(outcome => reviewOutcomeKnowledgePatternSchema.parse(outcome));
				const plan = getRemediationPlaybook(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
					...(parsedOutcomes ? { outcomes: parsedOutcomes } : {}),
					...(evaluate_rollout !== undefined ? { evaluateRollout: evaluate_rollout } : {}),
				});
				return jsonResult({ ...plan, summary: formatRemediationPlaybookSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
