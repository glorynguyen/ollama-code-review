import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewRolloutPlan,
	formatReviewRolloutSummary,
	REVIEW_ROLLOUT_MAX_CANARY_PERCENT,
	REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES,
	REVIEW_ROLLOUT_MAX_RUNS,
	REVIEW_ROLLOUT_MAX_SAMPLE_SIZE,
	REVIEW_ROLLOUT_MIN_CANARY_PERCENT,
	REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES,
	REVIEW_ROLLOUT_MIN_RUNS,
	REVIEW_ROLLOUT_MIN_SAMPLE_SIZE,
} from '../../core/reviewRolloutPlanner';
import {
	REVIEW_CHANGE_SIMULATOR_ID_PATTERN,
	REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES,
} from '../../core/reviewChangeSimulator';
import { reviewChangeCandidateSchema, reviewChangeSignalSchema } from './reviewChangeSimulatorTools';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const unitRate = z.number().min(0).max(1);
export const reviewRolloutOptionsSchema = z.object({
	sampleSize: z.number().int().min(REVIEW_ROLLOUT_MIN_SAMPLE_SIZE).max(REVIEW_ROLLOUT_MAX_SAMPLE_SIZE).optional(),
	canaryPercent: z.number().int().min(REVIEW_ROLLOUT_MIN_CANARY_PERCENT).max(REVIEW_ROLLOUT_MAX_CANARY_PERCENT).optional(),
	schedule: z.object({
		intervalMinutes: z.number().int().min(REVIEW_ROLLOUT_MIN_INTERVAL_MINUTES).max(REVIEW_ROLLOUT_MAX_INTERVAL_MINUTES).optional(),
		maxRuns: z.number().int().min(REVIEW_ROLLOUT_MIN_RUNS).max(REVIEW_ROLLOUT_MAX_RUNS).optional(),
	}).optional(),
	rollback: z.object({
		recallDrop: unitRate.optional(),
		falsePositiveIncrease: unitRate.optional(),
		averageScoreDrop: unitRate.optional(),
		anchorAccuracyDrop: unitRate.optional(),
	}).optional(),
});

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewRolloutPlannerTools(server: McpServer): void {
	server.registerTool(
		'plan_review_rollout',
		{
			description: 'Build a read-only dry-run canary rollout plan from the same aggregate baseline and candidate signals accepted by simulate_review_change. Selects a promotable candidate, defines sample size, schedule, canary percentage and rollback thresholds; never calls a provider, schedules work, changes configuration, pushes or deploys.',
			inputSchema: {
				baseline: reviewChangeSignalSchema.describe('Aggregate baseline metrics and target identifiers only.'),
				candidates: z.array(reviewChangeCandidateSchema).max(REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES).optional().describe('Bounded aggregate candidate signals; raw payload fields are not accepted.'),
				candidateId: z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN).optional().describe('Candidate to plan; defaults to the simulator recommended candidate.'),
				rollout: reviewRolloutOptionsSchema.optional().describe('Dry-run canary sample, schedule and rollback thresholds; no execution is performed.'),
			},
		},
		async ({ baseline, candidates, candidateId, rollout }) => {
			try {
				const plan = buildReviewRolloutPlan({
					baseline,
					...(candidates ? { candidates } : {}),
					...(candidateId ? { candidateId } : {}),
					...(rollout ? { rollout } : {}),
				});
				return jsonResult({ ...plan, summary: formatReviewRolloutSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
