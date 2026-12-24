export type TestFirstPhase = 'pre_fix' | 'post_fix';

export interface TestFirstRunEvidence {
	ran: boolean;
	passed: boolean;
}

export interface TestFirstEvidence {
	testFile: string;
	preFix: TestFirstRunEvidence;
	postFix?: TestFirstRunEvidence;
}

export interface TestFirstArtifact {
	filePath: string;
	code: string;
	originalCode?: string;
	exists?: boolean;
}

export interface TestFirstContext {
	testFile: string;
	testCode: string;
	preFix: TestFirstRunEvidence;
}

export type AgentLoopStatus =
	| 'applied'
	| 'no_fix'
	| 'verification_failed'
	| 'post_apply_verification_failed'
	| 'verification_unavailable'
	| 'approval_required'
	| 'approval_denied'
	| 'apply_unavailable'
	| 'cancelled'
	| 'error';

export interface AgentLoopFinding {
	id: string;
	message: string;
	file?: string;
	line?: number;
}

export interface AgentLoopVerificationResult {
	ran: boolean;
	passed: boolean;
	summary: string;
}

export interface AgentLoopStep {
	stage: 'generate' | 'verify' | 'approval' | 'apply' | 'post_apply_verify';
	status: 'completed' | 'failed' | 'skipped';
}

export interface AgentLoopResult<TFix> {
	status: AgentLoopStatus;
	finding: AgentLoopFinding;
	testFirst?: TestFirstEvidence;
	fix?: TFix;
	verification?: AgentLoopVerificationResult;
	postApplyVerification?: AgentLoopVerificationResult;
	approved?: boolean;
	steps: AgentLoopStep[];
	error?: string;
}

export interface AgentLoopDependencies<TFix, TContext> {
	generateFix(finding: AgentLoopFinding, context: TContext): Promise<TFix | undefined>;
	verifyFix(fix: TFix, context: TContext): Promise<AgentLoopVerificationResult>;
	requestApproval?(fix: TFix, verification: AgentLoopVerificationResult, context: TContext): Promise<boolean>;
	applyFix?(fix: TFix, context: TContext): Promise<void>;
	verifyAppliedFix?(fix: TFix, context: TContext): Promise<AgentLoopVerificationResult>;
	isCancelled?(context: TContext): boolean | Promise<boolean>;
}

export interface AgentLoopOptions {
	stopOnFailure?: boolean;
}

export async function runVerifiedAgentLoop<TFix, TContext>(
	finding: AgentLoopFinding,
	context: TContext,
	dependencies: AgentLoopDependencies<TFix, TContext>,
): Promise<AgentLoopResult<TFix>> {
	const steps: AgentLoopStep[] = [];
	let fix: TFix | undefined;
	let verification: AgentLoopVerificationResult | undefined;
	let postApplyVerification: AgentLoopVerificationResult | undefined;
	let approved: boolean | undefined;

	const makeResult = (status: AgentLoopStatus, error?: string): AgentLoopResult<TFix> => ({
		status,
		finding,
		fix,
		verification,
		...(postApplyVerification ? { postApplyVerification } : {}),
		approved,
		steps,
		...(error ? { error } : {}),
	});
	const isCancelled = async (): Promise<boolean> => dependencies.isCancelled?.(context) ?? false;

	try {
		if (await isCancelled()) {
			return makeResult('cancelled');
		}

		try {
			fix = await dependencies.generateFix(finding, context);
		} catch (error) {
			steps.push({ stage: 'generate', status: 'failed' });
			return makeResult('error', errorMessage(error));
		}
		steps.push({ stage: 'generate', status: 'completed' });
		if (fix === undefined || fix === null) {
			return makeResult('no_fix');
		}

		if (typeof dependencies.verifyFix !== 'function') {
			steps.push({ stage: 'verify', status: 'skipped' });
			return makeResult('verification_unavailable');
		}
		try {
			verification = await dependencies.verifyFix(fix, context);
		} catch (error) {
			steps.push({ stage: 'verify', status: 'failed' });
			return makeResult('error', errorMessage(error));
		}
		if (!verification || typeof verification.ran !== 'boolean' || typeof verification.passed !== 'boolean') {
			steps.push({ stage: 'verify', status: 'skipped' });
			return makeResult('verification_unavailable');
		}
		steps.push({ stage: 'verify', status: verification.passed ? 'completed' : 'failed' });
		if (!verification.ran) {
			return makeResult('verification_unavailable');
		}
		if (!verification.passed) {
			return makeResult('verification_failed');
		}

		if (await isCancelled()) {
			return makeResult('cancelled');
		}
		if (typeof dependencies.requestApproval !== 'function') {
			steps.push({ stage: 'approval', status: 'skipped' });
			return makeResult('approval_required');
		}
		try {
			approved = await dependencies.requestApproval(fix, verification, context);
		} catch (error) {
			steps.push({ stage: 'approval', status: 'failed' });
			return makeResult('error', errorMessage(error));
		}
		steps.push({ stage: 'approval', status: 'completed' });
		if (!approved) {
			return makeResult('approval_denied');
		}

		if (await isCancelled()) {
			return makeResult('cancelled');
		}
		if (typeof dependencies.applyFix !== 'function') {
			steps.push({ stage: 'apply', status: 'skipped' });
			return makeResult('apply_unavailable');
		}
		try {
			await dependencies.applyFix(fix, context);
		} catch (error) {
			steps.push({ stage: 'apply', status: 'failed' });
			return makeResult('error', errorMessage(error));
		}
		steps.push({ stage: 'apply', status: 'completed' });
		if (await isCancelled()) {
			return makeResult('cancelled');
		}
		if (typeof dependencies.verifyAppliedFix === 'function') {
			try {
				postApplyVerification = await dependencies.verifyAppliedFix(fix, context);
			} catch (error) {
				const message = errorMessage(error);
				postApplyVerification = { ran: false, passed: false, summary: message };
				steps.push({ stage: 'post_apply_verify', status: 'failed' });
				return makeResult('error', message);
			}
			if (!postApplyVerification || typeof postApplyVerification.ran !== 'boolean' || typeof postApplyVerification.passed !== 'boolean') {
				steps.push({ stage: 'post_apply_verify', status: 'skipped' });
				return makeResult('applied');
			}
			if (!postApplyVerification.ran) {
				steps.push({ stage: 'post_apply_verify', status: 'skipped' });
				return makeResult('applied');
			}
			steps.push({ stage: 'post_apply_verify', status: postApplyVerification.passed ? 'completed' : 'failed' });
			if (!postApplyVerification.passed) {
				return makeResult('post_apply_verification_failed');
			}
		}
		return makeResult('applied');
	} catch (error) {
		return makeResult('error', errorMessage(error));
	}
}

export async function runVerifiedAgentLoopForFindings<TFix, TContext>(
	findings: readonly AgentLoopFinding[],
	context: TContext,
	dependencies: AgentLoopDependencies<TFix, TContext>,
	options: AgentLoopOptions = {},
): Promise<AgentLoopResult<TFix>[]> {
	const results: AgentLoopResult<TFix>[] = [];
	const stopOnFailure = options.stopOnFailure ?? true;
	for (const finding of findings) {
		const result = await runVerifiedAgentLoop(finding, context, dependencies);
		results.push(result);
		if (stopOnFailure && result.status !== 'applied') {
			break;
		}
	}
	return results;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
