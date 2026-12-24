import {
	AgentJobManager,
	type AgentJobContext,
	type AgentJobDependencies,
	type AgentJobStore,
} from '../core/agentJobs';
import type { AgentLoopFinding, AgentLoopVerificationResult, TestFirstArtifact, TestFirstPhase } from '../core/agentLoop';
import {
	createVerifiedFixLoopVerification,
	type VerifiedFixLoopContext,
	type VerifiedFixLoopVerificationOptions,
} from './verifiedFixLoop';

export interface AgentJobRuntimeOptions<TFix> extends VerifiedFixLoopVerificationOptions {
	jobStore?: AgentJobStore;
	generateFix(finding: AgentLoopFinding, context: VerifiedFixLoopContext): Promise<TFix | undefined>;
	verifyFix?(fix: TFix, context: VerifiedFixLoopContext): Promise<AgentLoopVerificationResult>;
	applyFix?(fix: TFix, context: VerifiedFixLoopContext): Promise<void>;
	verifyAppliedFix?(fix: TFix, context: VerifiedFixLoopContext): Promise<AgentLoopVerificationResult>;
	isCancelled?(context: VerifiedFixLoopContext): boolean | Promise<boolean>;
	generateTest?(finding: AgentLoopFinding, context: VerifiedFixLoopContext): Promise<TestFirstArtifact | undefined>;
	runTest?(artifact: TestFirstArtifact, phase: TestFirstPhase, context: VerifiedFixLoopContext, fix?: TFix): Promise<AgentLoopVerificationResult>;
	applyTest?(artifact: TestFirstArtifact, fix: TFix, context: VerifiedFixLoopContext): Promise<void>;
}

export function createAgentJobRuntime<TFix>(options: AgentJobRuntimeOptions<TFix>): AgentJobManager {
	const verifyFix = options.verifyFix ?? createVerifiedFixLoopVerification<TFix>({
		configuredCommands: options.configuredCommands,
		autoDetect: options.autoDetect,
		timeoutMs: options.timeoutMs,
		spawnFn: options.spawnFn,
	});
	const dependencies: AgentJobDependencies = {
		generateFix: (finding, context) => options.generateFix(finding, context),
		verifyFix: (fix, context) => verifyFix(fix as TFix, context),
		isCancelled: options.isCancelled,
	};
	if (options.applyFix) {
		dependencies.applyFix = (fix, context) => options.applyFix!(fix as TFix, context);
	}
	if (options.verifyAppliedFix) {
		dependencies.verifyAppliedFix = (fix, context) => options.verifyAppliedFix!(fix as TFix, context);
	}
	if (options.generateTest && options.runTest) {
		dependencies.testFirst = {
			generateTest: (finding, context) => options.generateTest!(finding, context),
			runTest: (artifact, phase, context, fix) => options.runTest!(artifact, phase, context, fix as TFix | undefined),
			...(options.applyTest ? {
				applyTest: (artifact, fix, context) => options.applyTest!(artifact, fix as TFix, context),
			} : {}),
		};
	}
	return new AgentJobManager(dependencies, { jobStore: options.jobStore });
}

export type AgentJobRuntimeContext = AgentJobContext;
