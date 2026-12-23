import * as vscode from 'vscode';
import { getOllamaModel } from './utils';
import { getActiveProfileName } from './profiles';
import { providerRegistry } from './providers';
import { normalizeReviewResult } from './reviewFindings/structuredReview';
import type { ValidatedStructuredReviewResult } from './reviewFindings/types';
import {
	createStructuredAgentHandoff,
	type AgentHandoff,
	type AgentHandoffMetadata,
	type AgentHandoffOptions,
} from './core';

export { resolveAgentHandoffVerificationCommands } from './core';
export type {
	AgentHandoff,
	AgentHandoffAnchor,
	AgentHandoffEvidence,
	AgentHandoffFinding,
	AgentHandoffMetadata,
	AgentHandoffOptions,
	AgentHandoffPatch,
} from './core';

export interface VsCodeAgentHandoffOptions extends AgentHandoffOptions {
	metadata?: Partial<AgentHandoffMetadata>;
}

export function createAgentHandoff(
	review: ValidatedStructuredReviewResult,
	diff: string,
	metadata: AgentHandoffMetadata,
	options: AgentHandoffOptions = {},
): AgentHandoff {
	return createStructuredAgentHandoff(review, diff, metadata, options);
}

export function createVsCodeAgentHandoff(
	review: ValidatedStructuredReviewResult,
	diff: string,
	context: vscode.ExtensionContext,
	options: VsCodeAgentHandoffOptions = {},
): AgentHandoff {
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const model = getOllamaModel(config);
	let provider = 'ollama';
	try {
		provider = providerRegistry.resolve(model).name;
	} catch {
		provider = 'ollama';
	}
	const metadata: AgentHandoffMetadata = {
		provider: options.metadata?.provider ?? provider,
		model: options.metadata?.model ?? model,
		profile: options.metadata?.profile ?? getActiveProfileName(context),
	};
	return createAgentHandoff(review, diff, metadata, {
		...options,
		workspaceRoot: options.workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
	});
}

export function createVsCodeAgentHandoffFromText(
	reviewText: string,
	diff: string,
	context: vscode.ExtensionContext,
	options: VsCodeAgentHandoffOptions = {},
): AgentHandoff {
	return createVsCodeAgentHandoff(normalizeReviewResult(reviewText, diff), diff, context, options);
}
