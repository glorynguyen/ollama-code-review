import type { AgentJob, AgentJobStatus } from './agentJobs';

export interface EvaluationCaseMetrics {
	totalActual: number;
	anchored: number;
	falsePositives: number;
	score: number;
	durationMs: number;
}

export interface EvaluationRunMetrics {
	provider?: string;
	model?: string;
	totalCases: number;
	totalExpected: number;
	totalMatched: number;
	totalDurationMs: number;
	cases: readonly EvaluationCaseMetrics[];
}

export type EvaluationRunProvider = () => readonly EvaluationRunMetrics[] | Promise<readonly EvaluationRunMetrics[]>;

export function createEvaluationRunProvider(
	primary: EvaluationRunProvider | undefined,
	fallback: () => readonly EvaluationRunMetrics[],
): EvaluationRunProvider {
	return async () => {
		let primaryRuns: readonly EvaluationRunMetrics[] = [];
		try {
			primaryRuns = await primary?.() ?? [];
		} catch {
			primaryRuns = [];
		}
		let fallbackRuns: readonly EvaluationRunMetrics[] = [];
		try {
			fallbackRuns = fallback();
		} catch {
			fallbackRuns = [];
		}
		const seen = new Set<string>();
		return [...primaryRuns, ...fallbackRuns].filter(run => {
			const key = JSON.stringify(run);
			if (seen.has(key)) {
				return false;
			}
			seen.add(key);
			return true;
		});
	};
}

export interface EvaluationMetrics {
	totalCases: number;
	totalExpected: number;
	totalMatched: number;
	recall: number;
	falsePositiveRate: number;
	anchorAccuracy: number;
	averageScore: number;
	totalDurationMs: number;
}

export interface EvaluationModelMetrics extends EvaluationMetrics {
	provider: string;
	model: string;
	runs: number;
}

export interface EvaluationObservabilitySummary extends EvaluationMetrics {
	totalRuns: number;
	models: EvaluationModelMetrics[];
}

export interface AgentJobMetrics {
	totalJobs: number;
	activeJobs: number;
	approvalRequiredJobs: number;
	appliedJobs: number;
	failedJobs: number;
	deniedJobs: number;
	cancelledJobs: number;
	verificationPassedJobs: number;
	verificationFailedJobs: number;
	postApplyVerificationPassedJobs: number;
	postApplyVerificationFailedJobs: number;
	approvalDecisionJobs: number;
	approvedJobs: number;
	applyAttemptedJobs: number;
	applyFailedJobs: number;
	verificationPassRate: number;
	approvalRate: number;
	applyFailureRate: number;
	averageDurationMs?: number;
	statusDistribution: Record<string, number>;
	recentJobs: Array<{ id: string; status: AgentJobStatus; durationMs?: number }>;
}

export interface AgentObservabilitySnapshot {
	jobs: AgentJobMetrics;
	evaluation: EvaluationObservabilitySummary;
}

const ACTIVE_STATUSES: AgentJobStatus[] = ['queued', 'running', 'approval_required'];
const FAILED_STATUSES: AgentJobStatus[] = ['verification_failed', 'post_apply_verification_failed', 'verification_unavailable', 'apply_unavailable', 'error'];

export function computeAgentJobMetrics(jobs: readonly AgentJob[], now = new Date()): AgentJobMetrics {
	const nowMs = now.getTime();
	const statusDistribution: Record<string, number> = {};
	let activeJobs = 0;
	let approvalRequiredJobs = 0;
	let appliedJobs = 0;
	let failedJobs = 0;
	let deniedJobs = 0;
	let cancelledJobs = 0;
	let verificationPassedJobs = 0;
	let verificationFailedJobs = 0;
	let postApplyVerificationPassedJobs = 0;
	let postApplyVerificationFailedJobs = 0;
	let approvalDecisionJobs = 0;
	let approvedJobs = 0;
	let applyAttemptedJobs = 0;
	let applyFailedJobs = 0;
	const terminalDurations: number[] = [];

	for (const job of jobs) {
		statusDistribution[job.status] = (statusDistribution[job.status] ?? 0) + 1;
		if (isActiveStatus(job.status)) {
			activeJobs++;
		} else {
			const duration = jobDurationMs(job, nowMs);
			if (duration !== undefined) {
				terminalDurations.push(duration);
			}
		}
		if (job.status === 'approval_required') {
			approvalRequiredJobs++;
		}
		if (job.status === 'applied') {
			appliedJobs++;
		}
		if (FAILED_STATUSES.includes(job.status)) {
			failedJobs++;
		}
		if (job.status === 'approval_denied') {
			deniedJobs++;
		}
		if (job.status === 'cancelled') {
			cancelledJobs++;
		}
		if (job.verification?.ran === true && job.verification.passed === true) {
			verificationPassedJobs++;
		}
		if (job.verification?.ran === true && job.verification.passed === false) {
			verificationFailedJobs++;
		}
		if (job.postApplyVerification?.ran === true && job.postApplyVerification.passed === true) {
			postApplyVerificationPassedJobs++;
		}
		if (job.postApplyVerification?.ran === true && job.postApplyVerification.passed === false) {
			postApplyVerificationFailedJobs++;
		}
		if (typeof job.approved === 'boolean') {
			approvalDecisionJobs++;
			if (job.approved) {
				approvedJobs++;
			}
		}
		const applyStep = job.steps.find(step => step.stage === 'apply');
		if (applyStep && applyStep.status !== 'skipped') {
			applyAttemptedJobs++;
			if (applyStep.status === 'failed') {
				applyFailedJobs++;
			}
		}
	}

	const verificationAttempts = verificationPassedJobs + verificationFailedJobs;

	return {
		totalJobs: jobs.length,
		activeJobs,
		approvalRequiredJobs,
		appliedJobs,
		failedJobs,
		deniedJobs,
		cancelledJobs,
		verificationPassedJobs,
		verificationFailedJobs,
		postApplyVerificationPassedJobs,
		postApplyVerificationFailedJobs,
		approvalDecisionJobs,
		approvedJobs,
		applyAttemptedJobs,
		applyFailedJobs,
		verificationPassRate: verificationAttempts === 0 ? 0 : verificationPassedJobs / verificationAttempts,
		approvalRate: approvalDecisionJobs === 0 ? 0 : approvedJobs / approvalDecisionJobs,
		applyFailureRate: applyAttemptedJobs === 0 ? 0 : applyFailedJobs / applyAttemptedJobs,
		averageDurationMs: terminalDurations.length > 0
			? Math.round(terminalDurations.reduce((sum, duration) => sum + duration, 0) / terminalDurations.length)
			: undefined,
		statusDistribution,
		recentJobs: jobs.slice(-10).reverse().map(job => ({
			id: job.id,
			status: job.status,
			durationMs: jobDurationMs(job, nowMs),
		})),
	};
}

export function computeEvaluationObservability(runs: readonly EvaluationRunMetrics[]): EvaluationObservabilitySummary {
	const groups = new Map<string, EvaluationRunMetrics[]>();
	for (const run of runs) {
		const provider = run.provider?.trim() || 'unknown';
		const model = run.model?.trim() || 'unknown';
		const key = JSON.stringify([provider, model]);
		const group = groups.get(key) ?? [];
		group.push(run);
		groups.set(key, group);
	}
	const models = [...groups.values()].map(modelRuns => {
		const first = modelRuns[0];
		return {
			provider: first.provider?.trim() || 'unknown',
			model: first.model?.trim() || 'unknown',
			runs: modelRuns.length,
			...summarizeEvaluationRuns(modelRuns),
		};
	}).sort((a, b) => b.runs - a.runs || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));

	return {
		totalRuns: runs.length,
		...summarizeEvaluationRuns(runs),
		models,
	};
}

export function buildAgentObservabilitySnapshot(
	jobs: readonly AgentJob[],
	runs: readonly EvaluationRunMetrics[],
	now = new Date(),
): AgentObservabilitySnapshot {
	return {
		jobs: computeAgentJobMetrics(jobs, now),
		evaluation: computeEvaluationObservability(runs),
	};
}

export function formatObservabilityReport(snapshot: AgentObservabilitySnapshot): string {
	const jobs = snapshot.jobs;
	const evaluation = snapshot.evaluation;
	const lines = [
		'## Agent Observability',
		'',
		'| Jobs | Active | Approval required | Applied | Failed | Denied | Cancelled |',
		'|---:|---:|---:|---:|---:|---:|---:|',
		`| ${jobs.totalJobs} | ${jobs.activeJobs} | ${jobs.approvalRequiredJobs} | ${jobs.appliedJobs} | ${jobs.failedJobs} | ${jobs.deniedJobs} | ${jobs.cancelledJobs} |`,
		'',
		'| Verification pass rate | Approval rate | Apply failure rate |',
		'|---:|---:|---:|',
		`| ${percent(jobs.verificationPassRate)} | ${percent(jobs.approvalRate)} | ${percent(jobs.applyFailureRate)} |`,
		'',
		`Post-apply verification: ${jobs.postApplyVerificationPassedJobs} passed | ${jobs.postApplyVerificationFailedJobs} failed`,
		'',
		'| Evaluation runs | Cases | Recall | False-positive rate | Anchor accuracy | Avg score |',
		'|---:|---:|---:|---:|---:|---:|',
		`| ${evaluation.totalRuns} | ${evaluation.totalCases} | ${percent(evaluation.recall)} | ${percent(evaluation.falsePositiveRate)} | ${percent(evaluation.anchorAccuracy)} | ${percent(evaluation.averageScore)} |`,
		'',
		'### Recent jobs',
		'',
	];
	if (jobs.recentJobs.length === 0) {
		lines.push('No agent jobs yet.');
	} else {
		lines.push('| Job | Status | Duration |', '|---|---|---:|');
		for (const job of jobs.recentJobs) {
			lines.push(`| ${markdownCell(job.id)} | ${markdownCell(job.status)} | ${job.durationMs === undefined ? '—' : `${job.durationMs}ms`} |`);
		}
	}
	if (evaluation.models.length > 0) {
		lines.push('', '### Models', '', '| Provider | Model | Runs | Recall | False-positive rate | Anchor accuracy |', '|---|---|---:|---:|---:|---:|');
		for (const model of evaluation.models) {
			lines.push(`| ${markdownCell(model.provider)} | ${markdownCell(model.model)} | ${model.runs} | ${percent(model.recall)} | ${percent(model.falsePositiveRate)} | ${percent(model.anchorAccuracy)} |`);
		}
	}
	return lines.join('\n') + '\n';
}

function summarizeEvaluationRuns(runs: readonly EvaluationRunMetrics[]): EvaluationMetrics {
	const cases = runs.flatMap(run => run.cases);
	const totalCases = runs.reduce((sum, run) => sum + run.totalCases, 0);
	const totalExpected = runs.reduce((sum, run) => sum + run.totalExpected, 0);
	const totalMatched = runs.reduce((sum, run) => sum + run.totalMatched, 0);
	const totalActual = cases.reduce((sum, result) => sum + result.totalActual, 0);
	const totalFalsePositives = cases.reduce((sum, result) => sum + result.falsePositives, 0);
	const totalAnchored = cases.reduce((sum, result) => sum + result.anchored, 0);
	const hasRuns = runs.length > 0;
	return {
		totalCases,
		totalExpected,
		totalMatched,
		recall: !hasRuns ? 0 : totalExpected === 0 ? 1 : totalMatched / totalExpected,
		falsePositiveRate: totalActual === 0 ? 0 : totalFalsePositives / totalActual,
		anchorAccuracy: !hasRuns ? 0 : totalActual === 0 ? 1 : totalAnchored / totalActual,
		averageScore: cases.length === 0 ? 0 : cases.reduce((sum, result) => sum + result.score, 0) / cases.length,
		totalDurationMs: runs.reduce((sum, run) => sum + run.totalDurationMs, 0),
	};
}

function isActiveStatus(status: AgentJobStatus): boolean {
	return ACTIVE_STATUSES.includes(status);
}

function jobDurationMs(job: AgentJob, nowMs: number): number | undefined {
	const created = new Date(job.createdAt).getTime();
	const updated = new Date(job.updatedAt).getTime();
	if (!Number.isFinite(created) || !Number.isFinite(updated)) {
		return undefined;
	}
	return Math.max(0, (isActiveStatus(job.status) ? nowMs : updated) - created);
}

function percent(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function markdownCell(value: string): string {
	return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
