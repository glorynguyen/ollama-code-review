import * as vscode from 'vscode';
import { getOllamaModel, resolvePrompt } from '../utils';
import { getEffectiveCommitPrompt } from '../config/promptLoader';
import { providerRegistry } from '../providers';

const DEFAULT_COMMIT_MESSAGE_PROMPT = "You are an expert at writing git commit messages for Semantic Release.\nGenerate a commit message based on the git diff below following the Conventional Commits specification.\n\n### Structural Requirements:\n1. **Subject Line**: <type>(<scope>): <short description>\n   - Keep under 50 characters.\n   - Use imperative mood (\"add\" not \"added\").\n   - Types: feat (new feature), fix (bug fix), docs, style, refactor, perf, test, build, ci, chore, revert.\n2. **Body**: Explain 'what' and 'why'. Required if the change is complex.\n3. **Breaking Changes**: If the diff contains breaking changes, the footer MUST start with \"BREAKING CHANGE:\" followed by a description.\n\n### Rules:\n- If the user's draft mentions a breaking change, prioritize documenting it in the footer.\n- Semantic Release triggers: 'feat' for MINOR, 'fix' for PATCH, and 'BREAKING CHANGE' in footer for MAJOR.\n- Output ONLY the raw commit message text. No markdown blocks, no \"Here is your message,\" no preamble.\n\nDeveloper's draft message (may reflect intent):\n${draftMessage}\n\nStaged git diff:\n---\n${diff}\n---";

export function createCommitMessageGenerator(outputChannel: vscode.OutputChannel) {
	async function getOllamaCommitMessage(diff: string, existingMessage?: string, ticketId?: string): Promise<string | 'PROMPT_COPIED'> {
		const config = vscode.workspace.getConfiguration('ollama-code-review');
		const mcpEnabled = config.get<boolean>('mcp.enabled', false);
		const model = getOllamaModel(config);
		const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
		const temperature = config.get<number>('temperature', 0.2); // Slightly more creative for commit messages

		// Resolve commit prompt using config hierarchy: default → settings → .ollama-review.yaml
		const promptTemplate = await getEffectiveCommitPrompt(DEFAULT_COMMIT_MESSAGE_PROMPT, outputChannel);

		const variables: Record<string, string> = {
			diff: diff,
			draftMessage: existingMessage && existingMessage.trim() ? existingMessage : '(none provided)',
		};

		let prompt = resolvePrompt(promptTemplate, variables);

		// Inject Jira ticket ID formatting rule into the prompt
		if (ticketId) {
			prompt += `\n\n### Jira Ticket Convention:\nThe subject line MUST include the ticket ID in square brackets immediately after the colon and space.\nFormat: <type>(<scope>): [${ticketId}] <short description>\nExample: feat(ui): [${ticketId}] add login button\nThis is mandatory — every commit message must include [${ticketId}] in the subject line.`;
		}

		if (mcpEnabled) {
			await vscode.env.clipboard.writeText(prompt);
			vscode.window.showInformationMessage('Commit message prompt copied to clipboard!');
			return 'PROMPT_COPIED';
		}

		try {
			let message = await providerRegistry.resolve(model).generate(prompt, {
				config,
				model,
				endpoint,
				temperature,
			});

			// Sometimes models add quotes or markdown blocks around the message, so we trim them.
			if (message.startsWith('```') && message.endsWith('```')) {
				message = message.substring(3, message.length - 3).trim();
			}
			if ((message.startsWith('"') && message.endsWith('"')) || (message.startsWith("'") && message.endsWith("'"))) {
				message = message.substring(1, message.length - 1);
			}

			// Ensure the ticket ID is present in the subject line even if the model forgot
			if (ticketId && !message.includes(`[${ticketId}]`)) {
				// Insert after the first ": " (type(scope): ...)
				const colonIdx = message.indexOf(': ');
				if (colonIdx !== -1) {
					message = message.slice(0, colonIdx + 2) + `[${ticketId}] ` + message.slice(colonIdx + 2);
				}
			}

			return message;
		} catch (error) {
			throw error;
		}
	}

	return getOllamaCommitMessage;
}
