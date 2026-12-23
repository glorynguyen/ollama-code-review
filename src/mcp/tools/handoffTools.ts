import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { mcpBridge } from '../context';
import { createVsCodeAgentHandoffFromText } from '../../agentHandoff';

export function registerHandoffTools(server: McpServer): void {
	server.registerTool(
		'get_agent_review_handoff',
		{
			description: 'Convert a code review into the schema 1.0 Agent Review Handoff JSON with stable finding IDs, validated anchors, diff evidence, suggested patches, and verification commands. No AI calls or command execution.',
			inputSchema: {
				review_text: z.string().describe('Review Markdown or structured review JSON to convert'),
				diff: z.string().optional().describe('Reviewed unified diff. Defaults to the staged diff when omitted.'),
				repository_path: z.string().optional().describe('Workspace repository path used for verification command detection.'),
				verification_commands: z.array(z.string()).optional().describe('Optional verification commands to include instead of auto-detecting package scripts.'),
			},
		},
		async ({ review_text, diff, repository_path, verification_commands }) => {
			const repoPath = await mcpBridge.resolveRepositoryPath(repository_path);
			mcpBridge.log(`get_agent_review_handoff: repo=${repoPath}`);
			const reviewedDiff = diff ?? await mcpBridge.runGit(repoPath, ['diff', '--staged']);
			const handoff = createVsCodeAgentHandoffFromText(review_text, reviewedDiff, mcpBridge.context, {
				workspaceRoot: repoPath,
				verificationCommands: verification_commands,
			});
			return { content: [{ type: 'text' as const, text: JSON.stringify(handoff, null, 2) }] };
		},
	);
}
