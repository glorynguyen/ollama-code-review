import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import {
	buildRemediationOutcomeLearning,
	REMEDIATION_OUTCOME_MAX_JOBS,
	type RemediationOutcomeLearnerPlan,
} from '../core/remediationOutcomeLearner';

export interface RemediationOutcomeLearnerOptions {
	jobIds?: readonly string[];
}

export class RemediationOutcomeLearnerInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RemediationOutcomeLearnerInputError';
	}
}

export function getRemediationOutcomeLearning(
	manager: AgentJobManager,
	options: RemediationOutcomeLearnerOptions = {},
): RemediationOutcomeLearnerPlan {
	const allJobs = manager.listJobs();
	let jobs: AgentJob[];
	if (options.jobIds === undefined) {
		jobs = allJobs
			.filter(isWorkflowJob)
			.sort(compareJobs)
			.slice(-REMEDIATION_OUTCOME_MAX_JOBS);
	} else {
		validateJobIds(options.jobIds);
		const selected = options.jobIds.map(id => manager.getJob(id));
		if (selected.some(job => !isWorkflowJob(job))) {
			throw new RemediationOutcomeLearnerInputError('jobIds must reference CI remediation or test-first jobs.');
		}
		const findingIds = new Set(selected.map(job => job.finding.id));
		jobs = allJobs.filter(job => isWorkflowJob(job) && findingIds.has(job.finding.id));
		const included = new Set(jobs.map(job => job.id));
		for (const job of selected) {
			if (!included.has(job.id)) {
				jobs.push(job);
			}
		}
		jobs = jobs.sort(compareJobs).slice(-REMEDIATION_OUTCOME_MAX_JOBS);
	}
	return buildRemediationOutcomeLearning({ jobs });
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > REMEDIATION_OUTCOME_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new RemediationOutcomeLearnerInputError(`jobIds must be an array of at most ${REMEDIATION_OUTCOME_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new RemediationOutcomeLearnerInputError('jobIds must be unique.');
	}
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
