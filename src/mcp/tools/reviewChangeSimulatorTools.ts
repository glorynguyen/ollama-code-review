import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
	buildReviewChangeSimulation,
	formatReviewChangeSimulationSummary,
	REVIEW_CHANGE_SIMULATOR_ID_PATTERN,
	REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES,
} from '../../core/reviewChangeSimulator';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const unitRate = z.number().min(0).max(1);
const targetFields = {
	profile: z.string().min(1).max(120).optional(),
	model: z.string().min(1).max(120).optional(),
	promptVariant: z.string().min(1).max(120).optional(),
};
const benchmarkFields = {
	totalCases: z.number().int().positive(),
	totalExpected: z.number().int().nonnegative(),
	recall: unitRate,
	falsePositiveRate: unitRate,
	anchorAccuracy: unitRate,
	averageScore: unitRate,
};
export const reviewChangeSignalSchema = z.object({
	...targetFields,
	...benchmarkFields,
});
export const reviewChangeCandidateSchema = z.object({
	id: z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN),
	...targetFields,
	...benchmarkFields,
});

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerReviewChangeSimulatorTools(server: McpServer): void {
	server.registerTool(
		'simulate_review_change',
		{
			description: 'Build a read-only what-if simulation comparing a baseline review configuration with candidate profile, prompt-variant, or model aggregate benchmark signals. Returns ranked decisions and approval/validation requirements; no AI calls, commands, raw review content, or configuration changes.',
			inputSchema: {
				baseline: reviewChangeSignalSchema.describe('Aggregate baseline metrics and target identifiers only; never include review text, findings, diffs, or benchmark cases.'),
				candidates: z.array(reviewChangeCandidateSchema).max(REVIEW_CHANGE_SIMULATOR_MAX_CANDIDATES).optional().describe('Bounded aggregate candidate signals with stable IDs; raw payload fields are not accepted.'),
			},
		},
		async ({ baseline, candidates }) => {
			try {
				const plan = buildReviewChangeSimulation({
					baseline,
					...(candidates ? { candidates } : {}),
				});
				return jsonResult({ ...plan, summary: formatReviewChangeSimulationSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
