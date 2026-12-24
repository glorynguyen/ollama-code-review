import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import {
	buildRegressionTriagePlan,
	REGRESSION_TRIAGE_MAX_JOBS,
	type RegressionTriagePlan,
	type RegressionTriageTrend,
} from '../core/regressionTriage';

export interface RegressionTriageOptions {
	jobIds?: readonly string[];
	trend?: RegressionTriageTrend;
}

export class RegressionTriageInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RegressionTriageInputError';
	}
}

export function getRegressionTriagePlan(
	manager: AgentJobManager,
	options: RegressionTriageOptions = {},
): RegressionTriagePlan {
	const ciJobs = manager.listJobs().filter(job => job.finding.id.startsWith('ci-'));
	let jobs: AgentJob[];
	if (options.jobIds === undefined) {
		jobs = ciJobs.slice(-REGRESSION_TRIAGE_MAX_JOBS);
	} else {
		validateJobIds(options.jobIds);
		const selected = options.jobIds.map(id => manager.getJob(id));
		if (selected.some(job => !job.finding.id.startsWith('ci-'))) {
			throw new RegressionTriageInputError('jobIds must reference CI remediation jobs.');
		}
		const findingIds = new Set(selected.map(job => job.finding.id));
		jobs = ciJobs.filter(job => findingIds.has(job.finding.id));
		const included = new Set(jobs.map(job => job.id));
		for (const job of selected) {
			if (!included.has(job.id)) {
				jobs.push(job);
			}
		}
	}
	jobs = jobs
		.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
		.slice(-REGRESSION_TRIAGE_MAX_JOBS);
	return buildRegressionTriagePlan(jobs, options.trend);
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > REGRESSION_TRIAGE_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new RegressionTriageInputError(`jobIds must be an array of at most ${REGRESSION_TRIAGE_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new RegressionTriageInputError('jobIds must be unique.');
	}
}
