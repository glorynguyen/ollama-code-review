import type { AgentJobRetryContext } from '../core/agentJobs';
import type { TestFirstContext } from '../core/agentLoop';
import type { SpawnFunction } from '../verification/runner';
import { resolveVerificationCommands } from '../verification/resolver';
import { runVerificationCommands } from '../verification/runner';
import type { VerificationSuiteResult } from '../verification/types';

export interface VerifiedFixLoopContext {
	candidateWorkspaceRoot: string;
	retry?: AgentJobRetryContext;
	testFirst?: TestFirstContext;
}

export interface VerifiedFixLoopVerificationOptions {
	configuredCommands?: string[];
	autoDetect?: boolean;
	timeoutMs?: number;
	spawnFn?: SpawnFunction;
}

export function createVerifiedFixLoopVerification<TFix>(
	options: VerifiedFixLoopVerificationOptions = {},
): (fix: TFix, context: VerifiedFixLoopContext) => Promise<VerificationSuiteResult> {
	return async (_fix, context) => {
		const commands = resolveVerificationCommands({
			workspaceRoot: context.candidateWorkspaceRoot,
			configuredCommands: options.configuredCommands,
			autoDetect: options.autoDetect,
		});
		return runVerificationCommands(commands, {
			cwd: context.candidateWorkspaceRoot,
			timeoutMs: options.timeoutMs,
		}, options.spawnFn);
	};
}
