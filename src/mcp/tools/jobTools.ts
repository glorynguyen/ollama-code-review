import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentJobManager } from '../../core/agentJobs';
import { buildAgentObservabilitySnapshot, type EvaluationRunProvider } from '../../core/observability';
import { mcpBridge } from '../context';

interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: 'text'; text: string }>;
	isError?: boolean;
}

const findingSchema = z.object({
	id: z.string().min(1),
	message: z.string().min(1),
	file: z.string().optional(),
	line: z.number().int().optional().describe('Source line; required by the VS Code job runtime.'),
});

function jsonResult(value: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }] };
}

function errorResult(error: unknown): ToolResult {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: 'text', text: message }], isError: true };
}

async function runJobTool(
	manager: AgentJobManager | undefined,
	action: (current: AgentJobManager) => unknown | Promise<unknown>,
): Promise<ToolResult> {
	try {
		if (!manager) {
			throw new Error('Agent job runtime is not configured.');
		}
		return jsonResult(await action(manager));
	} catch (error) {
		return errorResult(error);
	}
}

function writeAccessResult(): ToolResult | undefined {
	if (!mcpBridge.getConfig().get<boolean>('mcp.allowWriteTools', false)) {
		return errorResult(new Error('MCP write tools are disabled.'));
	}
	return undefined;
}

export function registerJobTools(
	server: McpServer,
	manager: AgentJobManager | undefined,
	allowWriteTools: boolean,
	getEvaluationRuns?: EvaluationRunProvider,
): void {
	server.registerTool(
		'list_agent_jobs',
		{
			description: 'List verified agent jobs and their current lifecycle state. No AI calls or command execution.',
			inputSchema: {},
		},
		async () => runJobTool(manager, current => current.listJobs()),
	);

	server.registerTool(
		'get_agent_job',
		{
			description: 'Get one verified agent job, including verification evidence and approval state.',
			inputSchema: { job_id: z.string().min(1) },
		},
		async ({ job_id }) => runJobTool(manager, current => current.getJob(job_id)),
	);

	server.registerTool(
		'get_agent_observability',
		{
			description: 'Get job lifecycle metrics, verification/approval/apply rates, and evaluation quality grouped by provider and model. No AI calls or command execution.',
			inputSchema: {},
		},
		async () => runJobTool(manager, async current => {
			const evaluationRuns = await getEvaluationRuns?.() ?? [];
			return buildAgentObservabilitySnapshot(current.listJobs(), evaluationRuns);
		}),
	);

	if (!allowWriteTools) {
		return;
	}

	server.registerTool(
		'create_agent_job',
		{
			description: 'Start a verified agent job through the configured runtime. Verification and explicit approval are required before the host apply callback.',
			inputSchema: {
				finding: findingSchema,
				candidate_workspace_root: z.string().min(1).describe('Workspace root used as the source for a disposable candidate verification workspace.'),
			},
		},
		async ({ finding, candidate_workspace_root }) => {
			const disabled = writeAccessResult();
			if (disabled) {
				return disabled;
			}
			return runJobTool(manager, async current => {
				const candidateWorkspaceRoot = await mcpBridge.resolveRepositoryPath(candidate_workspace_root);
				return current.createJob(finding, { candidateWorkspaceRoot });
			});
		},
	);

	server.registerTool(
		'approve_agent_job',
		{
			description: 'Approve a verified agent job waiting for approval. The host apply callback still controls whether changes are written.',
			inputSchema: { job_id: z.string().min(1) },
		},
		async ({ job_id }) => {
			const disabled = writeAccessResult();
			if (disabled) {
				return disabled;
			}
			return runJobTool(manager, current => current.approveJob(job_id));
		},
	);

	server.registerTool(
		'deny_agent_job',
		{
			description: 'Deny a verified agent job waiting for approval and prevent the apply step.',
			inputSchema: { job_id: z.string().min(1) },
		},
		async ({ job_id }) => {
			const disabled = writeAccessResult();
			if (disabled) {
				return disabled;
			}
			return runJobTool(manager, current => current.denyJob(job_id));
		},
	);

	server.registerTool(
		'cancel_agent_job',
		{
			description: 'Cancel an active verified agent job. Cancellation is checked before apply.',
			inputSchema: { job_id: z.string().min(1) },
		},
		async ({ job_id }) => {
			const disabled = writeAccessResult();
			if (disabled) {
				return disabled;
			}
			return runJobTool(manager, current => current.cancelJob(job_id));
		},
	);
}
