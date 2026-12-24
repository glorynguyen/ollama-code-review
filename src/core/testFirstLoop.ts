import {
	runVerifiedAgentLoop,
	type AgentLoopDependencies,
	type AgentLoopFinding,
	type AgentLoopResult,
	type AgentLoopStep,
	type AgentLoopStatus,
	type AgentLoopVerificationResult,
	type TestFirstArtifact,
	type TestFirstEvidence,
	type TestFirstPhase,
} from './agentLoop';

export interface TestFirstLoopDependencies<TFix, TContext> extends AgentLoopDependencies<TFix, TContext> {
	generateTest(finding: AgentLoopFinding, context: TContext): Promise<TestFirstArtifact | undefined>;
	runTest(artifact: TestFirstArtifact, phase: TestFirstPhase, context: TContext, fix?: TFix): Promise<AgentLoopVerificationResult>;
	applyTest?(artifact: TestFirstArtifact, fix: TFix, context: TContext): Promise<void>;
	onEvidence?(evidence: TestFirstEvidence): void;
}

export async function runTestFirstAgentLoop<TFix, TContext>(
	finding: AgentLoopFinding,
	context: TContext,
	dependencies: TestFirstLoopDependencies<TFix, TContext>,
): Promise<AgentLoopResult<TFix>> {
	const steps: AgentLoopStep[] = [];
	let artifact: TestFirstArtifact | undefined;
	try {
		artifact = await dependencies.generateTest(finding, context);
	} catch {
		steps.push({ stage: 'generate', status: 'failed' });
		return makeResult(finding, 'error', steps, undefined, 'Test generation failed.');
	}
	if (!artifact) {
		steps.push({ stage: 'generate', status: 'completed' });
		return makeResult(finding, 'no_fix', steps);
	}
	const normalizedTestPath = artifact.filePath.replace(/\\/g, '/').replace(/^\.\//, '');
	const normalizedSourcePath = finding.file?.replace(/\\/g, '/').replace(/^\.\//, '');
	if (!artifact.filePath.trim() || typeof artifact.code !== 'string' || !artifact.code.trim()
		|| (artifact.exists !== undefined && typeof artifact.exists !== 'boolean')
		|| (artifact.exists === true && typeof artifact.originalCode !== 'string')
		|| (normalizedSourcePath && normalizedTestPath === normalizedSourcePath)) {
		steps.push({ stage: 'generate', status: 'failed' });
		return makeResult(finding, 'error', steps, undefined, 'Test generation returned an invalid test artifact.');
	}
	steps.push({ stage: 'generate', status: 'completed' });

	let preFix: AgentLoopVerificationResult;
	try {
		preFix = await dependencies.runTest(artifact, 'pre_fix', context);
	} catch {
		steps.push({ stage: 'verify', status: 'failed' });
		return makeResult(finding, 'verification_failed', steps, {
			testFile: artifact.filePath,
			preFix: { ran: false, passed: false },
		}, 'Test-first pre-fix test could not be run.');
	}
	const evidence: TestFirstEvidence = {
		testFile: artifact.filePath,
		preFix: { ran: preFix.ran, passed: preFix.passed },
	};
	dependencies.onEvidence?.(evidence);
	const reproduced = preFix.ran && !preFix.passed;
	steps.push({ stage: 'verify', status: reproduced ? 'completed' : 'failed' });
	if (!reproduced) {
		return makeResult(finding, 'verification_failed', steps, evidence, preFix.ran && preFix.passed
			? 'Test-first precondition failed: the regression test passed before the fix.'
			: 'Test-first precondition failed: the regression test did not run.');
	}

	const testContext = {
		...context,
		testFirst: {
			testFile: artifact.filePath,
			testCode: artifact.code,
			preFix: evidence.preFix,
		},
	} as TContext;
	const result = await runVerifiedAgentLoop<TFix, TContext>(finding, testContext, {
		...dependencies,
		verifyFix: async (fix, currentContext) => {
			const verification = await dependencies.verifyFix(fix, currentContext);
			if (!verification.ran || !verification.passed) {
				return verification;
			}
			let postFix: AgentLoopVerificationResult;
			try {
				postFix = await dependencies.runTest(artifact, 'post_fix', currentContext, fix);
			} catch {
				evidence.postFix = { ran: false, passed: false };
				dependencies.onEvidence?.(evidence);
				return { ran: true, passed: false, summary: 'Test-first post-fix test could not be run.' };
			}
			evidence.postFix = { ran: postFix.ran, passed: postFix.passed };
			dependencies.onEvidence?.(evidence);
			if (!postFix.ran || !postFix.passed) {
				return { ran: true, passed: false, summary: 'Test-first post-fix test did not pass.' };
			}
			return verification;
		},
		applyFix: dependencies.applyFix
			? async (fix, currentContext) => {
				await dependencies.applyFix!(fix, currentContext);
				if (dependencies.applyTest) {
					await dependencies.applyTest(artifact, fix, currentContext);
				}
			}
			: undefined,
	});
	return { ...result, testFirst: evidence, steps: [...steps, ...result.steps] };
}

function makeResult<TFix>(
	finding: AgentLoopFinding,
	status: AgentLoopStatus,
	steps: AgentLoopStep[],
	testFirst?: TestFirstEvidence,
	error?: string,
): AgentLoopResult<TFix> {
	return {
		status,
		finding,
		steps,
		...(testFirst ? { testFirst } : {}),
		...(error ? { error } : {}),
	};
}
