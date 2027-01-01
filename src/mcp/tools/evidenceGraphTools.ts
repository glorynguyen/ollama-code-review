import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import { getEvidenceGraph } from '../../agent/evidenceGraph';
import {
	EVIDENCE_GRAPH_MAX_KNOWLEDGE,
	EVIDENCE_GRAPH_MAX_REFERENCES,
	EVIDENCE_GRAPH_MAX_ROLLOUTS,
	EVIDENCE_GRAPH_MAX_JOBS,
	formatEvidenceGraphSummary,
} from '../../core/evidenceGraph';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from '../../core/reviewChangeSimulator';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const stableId = z.string().regex(REVIEW_CHANGE_SIMULATOR_ID_PATTERN);
const stableIds = z.array(stableId).max(EVIDENCE_GRAPH_MAX_REFERENCES).optional();
const optionalCount = z.number().int().nonnegative().optional();

function rolloutAliases(value: unknown): unknown {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return value;
	}
	const record = value as Record<string, unknown>;
	return {
		...record,
		runId: record.runId ?? record.run_id,
		jobId: record.jobId ?? record.job_id,
		findingId: record.findingId ?? record.finding_id,
		candidateId: record.candidateId ?? record.candidate_id,
		sampleSize: record.sampleSize ?? record.sample_size,
		totalExpected: record.totalExpected ?? record.total_expected,
	};
}

function knowledgeAliases(value: unknown): unknown {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return value;
	}
	const record = value as Record<string, unknown>;
	return {
		...record,
		patternId: record.patternId ?? record.pattern_id,
		findingIds: record.findingIds ?? record.finding_ids,
		jobIds: record.jobIds ?? record.job_ids,
	};
}

export const evidenceRolloutSchema = z.preprocess(
	rolloutAliases,
	z.object({
		runId: stableId,
		jobId: stableId.optional(),
		findingId: stableId.optional(),
		candidateId: stableId.optional(),
		status: z.enum(['completed', 'running', 'failed', 'cancelled']),
		decision: z.enum(['continue', 'promote', 'rollback_review', 'manual_review', 'insufficient_evidence']),
		sampleSize: optionalCount,
		totalExpected: optionalCount,
	}),
);

export const evidenceKnowledgeSchema = z.preprocess(
	knowledgeAliases,
	z.object({
		id: stableId,
		patternId: stableId.optional(),
		findingIds: stableIds,
		jobIds: stableIds,
		kind: z.enum(['knowledge', 'rule', 'manual_review']),
		validation: z.enum(['benchmark', 'manual_review']),
		status: z.enum(['approval_required', 'manual_review', 'none']).optional(),
	}),
);

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

export function registerEvidenceGraphTools(server: McpServer, manager: AgentJobManager | undefined): void {
	server.registerTool(
		'trace_review_evidence',
		{
			description: 'Build a read-only evidence graph linking stable review finding, remediation job, verification, rollout run, and knowledge IDs. Accepts bounded job IDs and aggregate rollout/knowledge signals only; returns bounded nodes/edges, aggregate metrics, dependencies, and approval boundaries without raw jobs, SARIF, findings, fixes, verification output, or review content, and never executes actions.',
			inputSchema: {
				job_ids: z.array(z.string().min(1)).max(EVIDENCE_GRAPH_MAX_JOBS).optional().describe('Optional bounded CI/test-first job IDs; rollout and knowledge references are included automatically.'),
				rollouts: z.array(evidenceRolloutSchema).max(EVIDENCE_GRAPH_MAX_ROLLOUTS).optional().describe('Bounded aggregate rollout signals with stable run/job/finding/candidate IDs, status, decision, and optional sample counts.'),
				knowledge: z.array(evidenceKnowledgeSchema).max(EVIDENCE_GRAPH_MAX_KNOWLEDGE).optional().describe('Bounded aggregate knowledge recommendations with stable IDs, optional pattern/finding/job references, kind, validation, and status.'),
			},
		},
		async ({ job_ids, rollouts, knowledge }) => {
			try {
				if (!manager) {
					throw new Error('Agent job runtime is not configured.');
				}
				const parsedRollouts = rollouts?.map(rollout => evidenceRolloutSchema.parse(rollout));
				const parsedKnowledge = knowledge?.map(item => evidenceKnowledgeSchema.parse(item));
				const plan = getEvidenceGraph(manager, {
					...(job_ids ? { jobIds: job_ids } : {}),
					...(parsedRollouts ? { rollouts: parsedRollouts } : {}),
					...(parsedKnowledge ? { knowledge: parsedKnowledge } : {}),
				});
				return jsonResult({ ...plan, summary: formatEvidenceGraphSummary(plan) });
			} catch (error) {
				return errorResult(error);
			}
		},
	);
}
