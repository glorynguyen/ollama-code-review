import {
	runVerifiedAgentLoop,
	type AgentLoopDependencies,
	type AgentLoopFinding,
	type AgentLoopStatus,
	type AgentLoopStep,
	type AgentLoopVerificationResult,
	type TestFirstArtifact,
	type TestFirstContext,
	type TestFirstEvidence,
	type TestFirstPhase,
} from './agentLoop';
import { runTestFirstAgentLoop } from './testFirstLoop';

export const AGENT_JOB_MAX_ATTEMPTS = 2;

export type AgentJobStatus = AgentLoopStatus | 'queued' | 'running';

export interface AgentJobRetryContext {
	previousJobId: string;
	attempt: number;
	previousStatus: AgentJobStatus;
}

export interface AgentJobContext {
	candidateWorkspaceRoot: string;
	retry?: AgentJobRetryContext;
	testFirst?: TestFirstContext;
}

export interface AgentJob {
	id: string;
	finding: AgentLoopFinding;
	retryOf?: string;
	attempt?: number;
	status: AgentJobStatus;
	testFirst?: TestFirstEvidence;
	fix?: unknown;
	verification?: AgentLoopVerificationResult;
	postApplyVerification?: AgentLoopVerificationResult;
	approved?: boolean;
	steps: AgentLoopStep[];
	error?: string;
	createdAt: string;
	updatedAt: string;
}

export interface TestFirstAgentDependencies {
	generateTest(finding: AgentLoopFinding, context: AgentJobContext): Promise<TestFirstArtifact | undefined>;
	runTest(artifact: TestFirstArtifact, phase: TestFirstPhase, context: AgentJobContext, fix?: unknown): Promise<AgentLoopVerificationResult>;
	applyTest?(artifact: TestFirstArtifact, fix: unknown, context: AgentJobContext): Promise<void>;
}

export interface AgentJobDependencies {
	generateFix(finding: AgentLoopFinding, context: AgentJobContext): Promise<unknown>;
	verifyFix(fix: unknown, context: AgentJobContext): Promise<AgentLoopVerificationResult>;
	applyFix?(fix: unknown, context: AgentJobContext): Promise<void>;
	verifyAppliedFix?(fix: unknown, context: AgentJobContext): Promise<AgentLoopVerificationResult>;
	isCancelled?(context: AgentJobContext): boolean | Promise<boolean>;
	testFirst?: TestFirstAgentDependencies;
}

export interface AgentJobStore {
	loadJobs(): AgentJob[];
	saveJobs(jobs: readonly AgentJob[]): void;
}

export interface AgentJobManagerOptions {
	createId?: () => string;
	now?: () => Date;
	jobStore?: AgentJobStore;
}

export type AgentJobErrorCode = 'NOT_FOUND' | 'NOT_WAITING_FOR_APPROVAL' | 'ALREADY_FINISHED' | 'RETRY_NOT_ALLOWED' | 'TEST_FIRST_UNAVAILABLE' | 'TEST_FIRST_ACTIVE';

export class AgentJobError extends Error {
	constructor(public readonly code: AgentJobErrorCode, message: string) {
		super(message);
		this.name = 'AgentJobError';
	}
}

interface PendingApproval {
	resolve(approved: boolean): void;
}

interface InternalAgentJob {
	job: AgentJob;
	context: AgentJobContext;
	cancelRequested: boolean;
	testFirst: boolean;
	pendingApproval?: PendingApproval;
}

interface RetryMetadata {
	retryOf: string;
	attempt: number;
	previousStatus: AgentJobStatus;
}

export class AgentJobManager {
	private readonly jobs = new Map<string, InternalAgentJob>();
	private nextId = 0;
	private readonly createId: () => string;
	private readonly now: () => Date;
	private jobStore?: AgentJobStore;

	constructor(private readonly dependencies: AgentJobDependencies, options: AgentJobManagerOptions = {}) {
		this.createId = options.createId ?? (() => `job-${++this.nextId}`);
		this.now = options.now ?? (() => new Date());
		this.jobStore = options.jobStore;
		this.restoreJobs();
	}

	setJobStore(jobStore?: AgentJobStore): void {
		if (this.jobStore === jobStore) {
			return;
		}
		this.jobStore = jobStore;
		if (jobStore) {
			this.restoreJobs();
		}
	}

	createJob(finding: AgentLoopFinding, context: AgentJobContext): AgentJob {
		return this.startJob(finding, context);
	}

	createTestFirstJob(finding: AgentLoopFinding, context: AgentJobContext): AgentJob {
		if (!this.dependencies.testFirst) {
			throw new AgentJobError('TEST_FIRST_UNAVAILABLE', 'Test-first remediation runtime is not configured.');
		}
		const hasActiveJob = [...this.jobs.values()].some(candidate => candidate.job.finding.id === finding.id
			&& !isTerminalStatus(candidate.job.status));
		if (hasActiveJob) {
			throw new AgentJobError('TEST_FIRST_ACTIVE', 'An active job already exists for this finding.');
		}
		return this.startJob(finding, context, undefined, true);
	}

	retryJob(id: string, context: AgentJobContext): AgentJob {
		const source = this.requireJob(id);
		if (source.job.testFirst || !source.job.finding.id.startsWith('ci-') || source.job.status !== 'verification_failed') {
			throw new AgentJobError('RETRY_NOT_ALLOWED', 'Only the latest CI remediation verification failure can be retried.');
		}
		if (typeof context?.candidateWorkspaceRoot !== 'string' || !context.candidateWorkspaceRoot.trim()) {
			throw new AgentJobError('RETRY_NOT_ALLOWED', 'candidateWorkspaceRoot is required to retry a CI remediation job.');
		}
		const history = [...this.jobs.values()].filter(candidate => candidate.job.finding.id === source.job.finding.id);
		const ordered = history
			.map((candidate, index) => ({ candidate, index }))
			.sort((left, right) => left.candidate.job.createdAt.localeCompare(right.candidate.job.createdAt)
				|| left.candidate.job.updatedAt.localeCompare(right.candidate.job.updatedAt)
				|| left.index - right.index);
		const latest = ordered[ordered.length - 1]?.candidate;
		const hasActiveJob = history.some(candidate => candidate.job.id !== id && !isTerminalStatus(candidate.job.status));
		const sourceAttempt = source.job.attempt ?? 1;
		if (latest?.job.id !== id || hasActiveJob || history.some(candidate => candidate.job.retryOf === id)
			|| history.length >= AGENT_JOB_MAX_ATTEMPTS || sourceAttempt >= AGENT_JOB_MAX_ATTEMPTS) {
			throw new AgentJobError('RETRY_NOT_ALLOWED', `Agent job ${id} is not eligible for retry; CI remediation is limited to ${AGENT_JOB_MAX_ATTEMPTS} attempts.`);
		}
		return this.startJob(source.job.finding, context, {
			retryOf: id,
			attempt: history.length + 1,
			previousStatus: source.job.status,
		});
	}

	private startJob(finding: AgentLoopFinding, context: AgentJobContext, retry?: RetryMetadata, testFirst = false): AgentJob {
		const id = this.createId();
		if (this.jobs.has(id)) {
			throw new Error(`Agent job ID already exists: ${id}`);
		}
		const timestamp = this.now().toISOString();
		const internal: InternalAgentJob = {
			job: {
				id,
				finding: { ...finding },
				...(retry ? { retryOf: retry.retryOf, attempt: retry.attempt } : {}),
				status: 'queued',
				steps: [],
				createdAt: timestamp,
				updatedAt: timestamp,
			},
			context: {
				...context,
				...(retry ? {
					retry: {
						previousJobId: retry.retryOf,
						attempt: retry.attempt,
						previousStatus: retry.previousStatus,
					},
				} : {}),
			},
			cancelRequested: false,
			testFirst,
		};
		this.jobs.set(id, internal);
		internal.job.status = 'running';
		internal.job.updatedAt = this.now().toISOString();
		void this.execute(internal);
		return this.snapshot(internal);
	}

	getJob(id: string): AgentJob {
		return this.snapshot(this.requireJob(id));
	}

	listJobs(): AgentJob[] {
		return [...this.jobs.values()].map(job => this.snapshot(job));
	}

	approveJob(id: string): AgentJob {
		return this.resolveApproval(id, true);
	}

	denyJob(id: string): AgentJob {
		return this.resolveApproval(id, false);
	}

	cancelJob(id: string): AgentJob {
		const internal = this.requireJob(id);
		if (isTerminalStatus(internal.job.status)) {
			throw new AgentJobError('ALREADY_FINISHED', `Agent job ${id} is already finished`);
		}
		internal.cancelRequested = true;
		internal.job.status = 'cancelled';
		this.touch(internal);
		const pending = internal.pendingApproval;
		internal.pendingApproval = undefined;
		pending?.resolve(false);
		return this.snapshot(internal);
	}

	private async execute(internal: InternalAgentJob): Promise<void> {
		try {
			const dependencies: AgentLoopDependencies<unknown, AgentJobContext> = {
				generateFix: async (finding, context) => {
					if (internal.cancelRequested) {
						return undefined;
					}
					const fix = await this.dependencies.generateFix(finding, context);
					if (fix !== undefined && fix !== null) {
						internal.job.fix = fix;
						this.touch(internal);
					}
					return fix;
				},
				verifyFix: async (fix, context) => {
					if (internal.cancelRequested) {
						return { ran: false, passed: false, summary: 'Cancelled' };
					}
					const verification = await this.dependencies.verifyFix(fix, context);
					internal.job.verification = verification;
					this.touch(internal);
					return verification;
				},
				requestApproval: (fix, verification) => this.requestApproval(internal, fix, verification),
				applyFix: this.dependencies.applyFix
					? async (fix, context) => {
						if (internal.cancelRequested) {
							throw new Error('Agent job cancelled');
						}
						internal.job.status = 'running';
						this.touch(internal);
						await this.dependencies.applyFix!(fix, context);
					}
					: undefined,
				verifyAppliedFix: this.dependencies.verifyAppliedFix
					? async (fix, context) => {
						if (internal.cancelRequested) {
							return { ran: false, passed: false, summary: 'Cancelled' };
						}
						const verification = await this.dependencies.verifyAppliedFix!(fix, context);
						internal.job.postApplyVerification = verification;
						this.touch(internal);
						return verification;
					}
					: undefined,
				isCancelled: async context => internal.cancelRequested || await this.dependencies.isCancelled?.(context) === true,
			};
			const result = internal.testFirst && this.dependencies.testFirst
				? await runTestFirstAgentLoop(internal.job.finding, internal.context, {
					...dependencies,
					generateTest: this.dependencies.testFirst.generateTest,
					runTest: this.dependencies.testFirst.runTest,
					applyTest: this.dependencies.testFirst.applyTest,
					onEvidence: evidence => {
						internal.job.testFirst = evidence;
						this.touch(internal);
					},
				})
				: await runVerifiedAgentLoop<unknown, AgentJobContext>(
					internal.job.finding,
					internal.context,
					dependencies,
				);
			if (result.testFirst !== undefined) {
				internal.job.testFirst = result.testFirst;
			}
			if (result.fix !== undefined) {
				internal.job.fix = result.fix;
			}
			internal.job.verification = result.verification;
			if (result.postApplyVerification !== undefined) {
				internal.job.postApplyVerification = result.postApplyVerification;
			}
			internal.job.approved = result.approved;
			internal.job.steps = result.steps;
			internal.job.error = result.error;
			internal.job.status = internal.cancelRequested ? 'cancelled' : result.status;
		} catch (error) {
			internal.job.status = internal.cancelRequested ? 'cancelled' : 'error';
			internal.job.error = errorMessage(error);
		} finally {
			internal.pendingApproval = undefined;
			this.touch(internal);
		}
	}

	private requestApproval(internal: InternalAgentJob, fix: unknown, verification: AgentLoopVerificationResult): Promise<boolean> {
		internal.job.fix = fix;
		internal.job.verification = verification;
		internal.job.status = 'approval_required';
		this.touch(internal);
		if (internal.cancelRequested) {
			return Promise.resolve(false);
		}
		return new Promise<boolean>(resolve => {
			internal.pendingApproval = { resolve };
		});
	}

	private resolveApproval(id: string, approved: boolean): AgentJob {
		const internal = this.requireJob(id);
		const pending = internal.pendingApproval;
		if (!pending) {
			throw new AgentJobError('NOT_WAITING_FOR_APPROVAL', `Agent job ${id} is not waiting for approval`);
		}
		internal.pendingApproval = undefined;
		internal.job.approved = approved;
		internal.job.status = 'running';
		this.touch(internal);
		pending.resolve(approved);
		return this.snapshot(internal);
	}

	private requireJob(id: string): InternalAgentJob {
		const internal = this.jobs.get(id);
		if (!internal) {
			throw new AgentJobError('NOT_FOUND', `Agent job not found: ${id}`);
		}
		return internal;
	}

	private snapshot(internal: InternalAgentJob): AgentJob {
		return {
			...internal.job,
			finding: { ...internal.job.finding },
			steps: internal.job.steps.map(step => ({ ...step })),
			...(internal.job.testFirst ? {
				testFirst: {
					...internal.job.testFirst,
					preFix: { ...internal.job.testFirst.preFix },
					...(internal.job.testFirst.postFix ? { postFix: { ...internal.job.testFirst.postFix } } : {}),
				},
			} : {}),
		};
	}

	private touch(internal: InternalAgentJob): void {
		internal.job.updatedAt = this.now().toISOString();
		this.persist();
	}

	private restoreJobs(): void {
		if (!this.jobStore) {
			return;
		}
		let jobs: AgentJob[];
		try {
			jobs = this.jobStore.loadJobs();
		} catch {
			return;
		}
		for (const job of jobs) {
			const match = /^job-(\d+)$/.exec(job.id);
			if (match) {
				this.nextId = Math.max(this.nextId, Number(match[1]));
			}
			if (!isTerminalStatus(job.status) || this.jobs.has(job.id)) {
				continue;
			}
			this.jobs.set(job.id, {
				job,
				context: { candidateWorkspaceRoot: '' },
				cancelRequested: true,
				testFirst: false,
			});
		}
	}

	private persist(): void {
		if (!this.jobStore) {
			return;
		}
		const jobs = [...this.jobs.values()]
			.map(internal => internal.job)
			.filter(job => isTerminalStatus(job.status))
			.map(job => ({ ...job, fix: undefined }));
		try {
			this.jobStore.saveJobs(jobs);
		} catch {
			return;
		}
	}
}

export function isTerminalStatus(status: AgentJobStatus): boolean {
	return !['queued', 'running', 'approval_required'].includes(status);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
