import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewRolloutEvaluation,
	formatReviewRolloutEvaluationSummary,
} from '../../core/reviewRolloutEvaluator';
import { REVIEW_ROLLOUT_MAX_SAMPLE_SIZE } from '../../core/reviewRolloutPlanner';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from '../../core/reviewChangeSimulator';
import { reviewChangeCandidateSchema, reviewChangeSignalSchema } from './reviewChangeSimulatorTools';
import { reviewRolloutOptionsSchema } from './reviewRolloutPlannerTools';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const unitRate = z.number().min(0).max(1);
const evaluationId = z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN);

function evaluationAliases(value: unknown): unknown {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return value;
	}
	const record = value as Record<string, unknown>;
	return {
		...record,
		runId: record.runId ?? record.run_id,
		jobId: record.jobId ?? record.job_id,
		findingId: record.findingId ?? record.finding_id,
		sampleSize: record.sampleSize ?? record.sample_size,
		totalExpected: record.totalExpected ?? record.total_expected,
		falsePositiveRate: record.falsePositiveRate ?? record.false_positive_rate,
		anchorAccuracy: record.anchorAccuracy ?? record.anchor_accuracy,
		averageScore: record.averageScore ?? record.average_score,
	};
}

export const reviewRolloutEvaluationSchema = z.preprocess(
	evaluationAliases,
	z.object({
		runId: evaluationId,
		jobId: evaluationId.optional(),
		findingId: evaluationId.optional(),
		status: z.enum(['completed', 'running', 'failed', 'cancelled']),
		sampleSize: z.number().int().min(1).max(REVIEW_ROLLOUT_MAX_SAMPLE_SIZE),
		totalExpected: z.number().int().nonnegative(),
		recall: unitRate,
		falsePositiveRate: unitRate,
		anchorAccuracy: unitRate,
		averageScore: unitRate,
	}),
);

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewRolloutEvaluatorTools(server: McpServer): void {
	server.registerTool(
		'evaluate_review_rollout',
		{
			description: 'Evaluate aggregate canary results against a baseline using stable run/job IDs, minimum sample evidence, promotion criteria, and rollback thresholds. Returns continue, promote, rollback_review, manual_review, or insufficient_evidence recommendations only; never promotes, rolls back, calls providers, changes configuration, pushes, or deploys.',
			inputSchema: {
				baseline: reviewChangeSignalSchema.describe('Aggregate baseline metrics and target identifiers only.'),
				candidate: reviewChangeCandidateSchema.describe('Aggregate candidate signal with a stable candidate ID; raw payload fields are not accepted.'),
				rollout: reviewRolloutOptionsSchema.optional().describe('Canary sample size and rollback thresholds; defaults match plan_review_rollout.'),
				evaluation: reviewRolloutEvaluationSchema.describe('Aggregate canary result with stable runId, optional jobId/findingId, status, sampleSize, totalExpected, and unit-interval metrics. Snake-case aliases are accepted.'),
			},
		},
		async ({ baseline, candidate, rollout, evaluation }) => {
			try {
				const parsedEvaluation = reviewRolloutEvaluationSchema.parse(evaluation);
				const plan = buildReviewRolloutEvaluation({
					baseline,
					candidate,
					...(rollout ? { rollout } : {}),
					evaluation: parsedEvaluation,
				});
				return jsonResult({ ...plan, summary: formatReviewRolloutEvaluationSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
