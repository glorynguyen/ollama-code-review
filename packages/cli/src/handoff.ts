import type { CliConfig } from './config';
import type { CliFinding } from './findings';
import {
	createAgentHandoffFromFindings,
	resolveAgentHandoffVerificationCommands,
	type AgentHandoff,
	type AgentHandoffOptions,
	type VerificationCommandOptions,
} from '../../../src/core';

export type {
	AgentHandoff,
	AgentHandoffAnchor,
	AgentHandoffEvidence,
	AgentHandoffFinding,
	AgentHandoffMetadata,
	AgentHandoffOptions,
	AgentHandoffPatch,
} from '../../../src/core';

export function resolveHandoffVerificationCommands(options: VerificationCommandOptions): string[] {
	return resolveAgentHandoffVerificationCommands(options);
}

export function createAgentHandoff(
	findings: readonly CliFinding[],
	diff: string,
	config: CliConfig,
	options: AgentHandoffOptions = {},
): AgentHandoff {
	return createAgentHandoffFromFindings(findings, diff, {
		provider: config.provider,
		model: config.model,
		profile: config.profile,
	}, options);
}
