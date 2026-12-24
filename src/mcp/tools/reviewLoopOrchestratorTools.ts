import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewLoopOrchestration,
	formatReviewLoopOrchestrationSummary,
} from '../../core/reviewLoopOrchestrator';
import {
	REVIEW_CHANGE_SIMULATOR_ID_PATTERN,
	REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES,
} from '../../core/reviewChangeSimulator';
import { REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS } from '../../core/reviewKnowledgeSteward';
import {
	reviewBenchmarksSchema,
	reviewCiFeedbackSchema,
	reviewLifecycleSchema,
} from './reviewFeedbackOptimizerTools';
import { reviewChangeCandidateSchema, reviewChangeSignalSchema } from './reviewChangeSimulatorTools';
import { reviewRolloutOptionsSchema } from './reviewRolloutPlannerTools';
import { reviewExistingKnowledgeIdsSchema, reviewKnowledgePatternSchema } from './reviewKnowledgeStewardTools';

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

export function registerReviewLoopOrchestratorTools(server: McpServer): void {
	server.registerTool(
		'orchestrate_review_loop',
		{
			description: 'Build a read-only agentic review-loop orchestration plan across feedback optimization, change simulation, dry-run rollout, and knowledge stewardship. Reuses aggregate planner inputs and dependency gates; never calls providers, creates jobs, changes files/configuration, pushes, or deploys.',
			inputSchema: {
				lifecycle: reviewLifecycleSchema.describe('Aggregate finding lifecycle counts only.'),
				benchmarks: reviewBenchmarksSchema.describe('Aggregate benchmark metrics only.'),
				ciFeedback: reviewCiFeedbackSchema.describe('Aggregate CI remediation feedback only.'),
				currentProfile: z.string().min(1).optional(),
				currentModel: z.string().min(1).optional(),
				baseline: reviewChangeSignalSchema.optional().describe('Optional aggregate baseline for simulation and rollout stages.'),
				candidates: z.array(reviewChangeCandidateSchema).max(REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES).optional().describe('Bounded aggregate candidates for simulation and rollout stages.'),
				candidateId: z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN).optional().describe('Optional candidate selection for rollout.'),
				rollout: reviewRolloutOptionsSchema.optional().describe('Dry-run canary options for the rollout stage.'),
				patterns: z.array(reviewKnowledgePatternSchema).max(REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS).optional().describe('Bounded aggregate patterns for knowledge stewardship.'),
				existingKnowledgeIds: reviewExistingKnowledgeIdsSchema.describe('Stable existing knowledge/rule IDs used only for deduplication.'),
			},
		},
		async ({ lifecycle, benchmarks, ciFeedback, currentProfile, currentModel, baseline, candidates, candidateId, rollout, patterns, existingKnowledgeIds }) => {
			try {
				const plan = buildReviewLoopOrchestration({
					...(lifecycle ? { lifecycle } : {}),
					...(benchmarks ? { benchmarks } : {}),
					...(ciFeedback ? { ciFeedback } : {}),
					...(currentProfile ? { currentProfile } : {}),
					...(currentModel ? { currentModel } : {}),
					...(baseline ? { baseline } : {}),
					...(candidates ? { candidates } : {}),
					...(candidateId ? { candidateId } : {}),
					...(rollout ? { rollout } : {}),
					...(patterns ? { patterns } : {}),
					...(existingKnowledgeIds ? { existingKnowledgeIds } : {}),
				});
				return jsonResult({ ...plan, summary: formatReviewLoopOrchestrationSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
