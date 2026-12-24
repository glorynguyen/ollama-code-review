import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewFeedbackOptimization,
	formatReviewFeedbackOptimizationSummary,
	REVIEW_FEEDBACK_MAX_BENCHMARKS,
} from '../../core/reviewFeedbackOptimizer';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const optionalCount = z.number().int().nonnegative().optional();
const unitRate = z.number().min(0).max(1);
export const reviewLifecycleSchema = z.object({
	totalFindings: optionalCount,
	dismissedFalsePositives: optionalCount,
	acceptedRisk: optionalCount,
	recurring: optionalCount,
	resolved: optionalCount,
}).optional();
const benchmarkSchema = z.object({
	model: z.string().min(1).optional(),
	totalCases: z.number().int().positive(),
	totalExpected: z.number().int().nonnegative(),
	recall: unitRate,
	falsePositiveRate: unitRate,
	anchorAccuracy: unitRate,
	averageScore: unitRate,
});
export const reviewBenchmarksSchema = z.array(benchmarkSchema).max(REVIEW_FEEDBACK_MAX_BENCHMARKS).optional();
export const reviewCiFeedbackSchema = z.object({
	failedFindings: optionalCount,
	manualReview: optionalCount,
	retryRecommended: optionalCount,
	recoveredFindings: optionalCount,
	recoveryRate: unitRate.optional(),
}).optional();

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewFeedbackOptimizerTools(server: McpServer): void {
	server.registerTool(
		'optimize_review_feedback',
		{
			description: 'Build a read-only agentic review feedback optimization plan from aggregate lifecycle, benchmark, and CI feedback signals. Returns prioritized recommendations with approval and benchmark/manual-review validation requirements; no AI calls, commands, or configuration changes.',
			inputSchema: {
				lifecycle: reviewLifecycleSchema.describe('Aggregate finding lifecycle counts; never include review text or finding content.'),
				benchmarks: reviewBenchmarksSchema.describe('Aggregate benchmark metrics only; cases, diffs, findings, and raw errors are not accepted.'),
				ciFeedback: reviewCiFeedbackSchema.describe('Aggregate CI remediation feedback counts and recovery rate only.'),
				currentProfile: z.string().min(1).optional(),
				currentModel: z.string().min(1).optional(),
			},
		},
		async ({ lifecycle, benchmarks, ciFeedback, currentProfile, currentModel }) => {
			try {
				const plan = buildReviewFeedbackOptimization({ lifecycle, benchmarks, ciFeedback, currentProfile, currentModel });
				return jsonResult({ ...plan, summary: formatReviewFeedbackOptimizationSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
