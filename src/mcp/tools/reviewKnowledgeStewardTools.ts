import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewKnowledgeSteward,
	formatReviewKnowledgeStewardSummary,
	REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS,
	REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS,
} from '../../core/reviewKnowledgeSteward';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from '../../core/reviewChangeSimulator';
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
export const reviewKnowledgePatternSchema = z.object({
	id: z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN),
	fileGlob: z.string().min(1).max(120).optional(),
	category: z.string().min(1).max(120).optional(),
	total: z.number().int().positive(),
	recurring: optionalCount,
	resolved: optionalCount,
	falsePositives: optionalCount,
});
export const reviewExistingKnowledgeIdsSchema = z.array(z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN)).max(REVIEW_KNOWLEDGE_STEWARD_MAX_EXISTING_IDS).optional();

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewKnowledgeStewardTools(server: McpServer): void {
	server.registerTool(
		'steward_review_knowledge',
		{
			description: 'Build a read-only agentic knowledge steward plan from aggregate lifecycle, benchmark, CI, and pattern signals. Recommends knowledge entries or file-scoped rules with evidence and validation gates; never calls AI, edits knowledge/rules/configuration, or accepts raw review content.',
			inputSchema: {
				lifecycle: reviewLifecycleSchema.describe('Aggregate finding lifecycle counts only.'),
				benchmarks: reviewBenchmarksSchema.describe('Aggregate benchmark metrics only; cases and raw errors are not accepted.'),
				ciFeedback: reviewCiFeedbackSchema.describe('Aggregate CI remediation feedback only.'),
				patterns: z.array(reviewKnowledgePatternSchema).max(REVIEW_KNOWLEDGE_STEWARD_MAX_PATTERNS).optional().describe('Bounded aggregate pattern identifiers, optional workspace-relative glob/category identifiers, and counts only.'),
				existingKnowledgeIds: reviewExistingKnowledgeIdsSchema.describe('Stable IDs of existing knowledge entries or rules used only for deduplication.'),
			},
		},
		async ({ lifecycle, benchmarks, ciFeedback, patterns, existingKnowledgeIds }) => {
			try {
				const plan = buildReviewKnowledgeSteward({
					...(lifecycle ? { lifecycle } : {}),
					...(benchmarks ? { benchmarks } : {}),
					...(ciFeedback ? { ciFeedback } : {}),
					...(patterns ? { patterns } : {}),
					...(existingKnowledgeIds ? { existingKnowledgeIds } : {}),
				});
				return jsonResult({ ...plan, summary: formatReviewKnowledgeStewardSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
