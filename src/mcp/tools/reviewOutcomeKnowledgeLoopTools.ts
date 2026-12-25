import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewOutcomeKnowledgeLoop,
	formatReviewOutcomeKnowledgeLoopSummary,
	REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS,
	REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES,
} from '../../core/reviewOutcomeKnowledgeLoop';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from '../../core/reviewChangeSimulator';
import { reviewExistingKnowledgeIdsSchema } from './reviewKnowledgeStewardTools';
import {
	reviewBenchmarksSchema,
	reviewCiFeedbackSchema,
	reviewLifecycleSchema,
} from './reviewFeedbackOptimizerTools';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const optionalCount = z.number().int().nonnegative().optional();
const stableId = z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN);
const stableIds = z.array(stableId).max(REVIEW_OUTCOME_KNOWLEDGE_MAX_REFERENCES).optional();

export const reviewOutcomeKnowledgePatternSchema = z.object({
	id: stableId.optional(),
	patternId: stableId.optional(),
	failureStage: z.enum(['generate', 'pre_apply_verification', 'approval', 'apply', 'post_apply_verification', 'runtime']).optional(),
	findingIds: stableIds,
	jobIds: stableIds,
	fileGlob: z.string().min(1).max(120).optional(),
	category: z.string().min(1).max(120).optional(),
	total: z.number().int().positive().optional(),
	outcomes: z.number().int().positive().optional(),
	recurring: optionalCount,
	resolved: optionalCount,
	recovered: optionalCount,
	falsePositives: optionalCount,
	testFirstComplete: optionalCount,
	testFirstIncomplete: optionalCount,
	postApplyPassed: optionalCount,
	postApplyFailed: optionalCount,
}).refine(value => Boolean(value.id ?? value.patternId ?? value.failureStage)
	&& (value.total ?? value.outcomes) !== undefined, 'An outcome pattern needs a stable ID or failureStage and total or outcomes.');

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewOutcomeKnowledgeLoopTools(server: McpServer): void {
	server.registerTool(
		'learn_review_outcome_knowledge',
		{
			description: 'Build a read-only review outcome knowledge loop from bounded aggregate remediation outcome patterns and stable finding/job references. Reuses knowledge stewardship, CI/benchmark/lifecycle evidence, deduplication, and benchmark/manual-review gates; never accepts raw jobs, SARIF, findings, fixes, verification output, or review content, and never changes knowledge, rules, configuration, jobs, pushes, or deploys.',
			inputSchema: {
				outcomes: z.array(reviewOutcomeKnowledgePatternSchema).max(REVIEW_OUTCOME_KNOWLEDGE_MAX_PATTERNS).optional().describe('Bounded aggregate outcome patterns. Accepts F-066 id/total/recurring/resolved fields or F-070 failureStage/outcomes/recovered fields, with optional stable findingIds/jobIds and fileGlob/category.'),
				lifecycle: reviewLifecycleSchema.describe('Optional aggregate review lifecycle counts only.'),
				benchmarks: reviewBenchmarksSchema.describe('Optional aggregate benchmark metrics only; cases and raw errors are not accepted.'),
				ciFeedback: reviewCiFeedbackSchema.describe('Optional aggregate F-070/F-060 CI outcome metrics only.'),
				existingKnowledgeIds: reviewExistingKnowledgeIdsSchema.describe('Stable existing knowledge/rule IDs used only for deduplication.'),
			},
		},
		async ({ outcomes, lifecycle, benchmarks, ciFeedback, existingKnowledgeIds }) => {
			try {
				const plan = buildReviewOutcomeKnowledgeLoop({
					...(outcomes ? { outcomes } : {}),
					...(lifecycle ? { lifecycle } : {}),
					...(benchmarks ? { benchmarks } : {}),
					...(ciFeedback ? { ciFeedback } : {}),
					...(existingKnowledgeIds ? { existingKnowledgeIds } : {}),
				});
				return jsonResult({ ...plan, summary: formatReviewOutcomeKnowledgeLoopSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
