import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import { getSafetyGovernance } from '../../agent/safetyGovernor';
import {
	SAFETY_GOVERNOR_MAX_ACTIONS,
	SAFETY_GOVERNOR_MAX_DEPENDENCIES,
	SAFETY_GOVERNOR_MAX_JOBS,
	formatSafetyGovernorSummary,
} from '../../core/safetyGovernor';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from '../../core/reviewChangeSimulator';
import { reviewChangeCandidateSchema, reviewChangeSignalSchema } from './reviewChangeSimulatorTools';
import { reviewRolloutOptionsSchema } from './reviewRolloutPlannerTools';
import { reviewRolloutEvaluationSchema } from './reviewRolloutEvaluatorTools';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const stableId = z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN);

function actionAliases(value: unknown): unknown {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return value;
	}
	const record = value as Record<string, unknown>;
	const usage = record.usage && typeof record.usage === 'object' && !Array.isArray(record.usage)
		? { ...(record.usage as Record<string, unknown>), runsCompleted: (record.usage as Record<string, unknown>).runsCompleted ?? (record.usage as Record<string, unknown>).runs_completed }
		: record.usage;
	return {
		...record,
		jobId: record.jobId ?? record.job_id,
		findingId: record.findingId ?? record.finding_id,
		dependsOn: record.dependsOn ?? record.depends_on,
		usage,
	};
}

export const safetyActionSchema = z.preprocess(
	actionAliases,
	z.object({
		id: stableId,
		type: z.enum(['retry', 'test_first', 'apply', 'rollout']),
		jobId: stableId.optional(),
		findingId: stableId.optional(),
		dependsOn: z.array(stableId).max(SAFETY_GOVERNOR_MAX_DEPENDENCIES).optional(),
		rollout: z.object({
			baseline: reviewChangeSignalSchema,
			candidate: reviewChangeCandidateSchema,
			rollout: reviewRolloutOptionsSchema.optional(),
			evaluation: reviewRolloutEvaluationSchema,
		}).optional(),
		usage: z.object({
			runsCompleted: z.number().int().nonnegative().optional(),
		}).optional(),
	}),
);

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerSafetyGovernorTools(server: McpServer, manager: AgentJobManager | undefined): void {
	server.registerTool(
		'govern_review_safety',
		{
			description: 'Evaluate read-only retry, test-first, apply, and rollout action requests against bounded job history, aggregate usage, dependency gates, and F-069 rollout evidence. Returns allow_with_approval, block, or manual_review with stable IDs and aggregate usage only; never returns raw jobs/findings/fixes/verification output or executes any action.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(SAFETY_GOVERNOR_MAX_JOBS).optional().describe('Optional bounded CI/test-first job IDs used to load finding history; action job references are also included automatically.'),
				actions: z.array(safetyActionSchema).max(SAFETY_GOVERNOR_MAX_ACTIONS).optional().describe('Bounded stable action requests. Remediation actions use jobId or findingId; rollout actions include aggregate baseline/candidate/evaluation signals and optional usage.runsCompleted.'),
			},
		},
		async ({ job_ids, actions }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const parsedActions = actions?.map(action => safetyActionSchema.parse(action));
				const plan = getSafetyGovernance(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
					...(parsedActions ? { actions: parsedActions } : {}),
				});
				return jsonResult({ ...plan, summary: formatSafetyGovernorSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
