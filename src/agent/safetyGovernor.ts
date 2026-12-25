import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import {
	buildSafetyGovernor,
	SAFETY_GOVERNOR_MAX_JOBS,
	type SafetyActionRequest,
	type SafetyGovernorPlan,
} from '../core/safetyGovernor';

export interface SafetyGovernorOptions {
	jobIds?: readonly string[];
	actions?: readonly SafetyActionRequest[];
}

export class SafetyGovernorInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SafetyGovernorInputError';
	}
}

export function getSafetyGovernance(
	manager: AgentJobManager,
	options: SafetyGovernorOptions = {},
): SafetyGovernorPlan {
	const allJobs = manager.listJobs().filter(isWorkflowJob);
	const actions = options.actions ?? [];
	if (options.jobIds !== undefined) {
		validateJobIds(options.jobIds);
	}
	const requestedIds = new Set<string>(options.jobIds ?? []);
	const requestedFindingIds = new Set<string>();
	for (const action of actions) {
		for (const id of [action.jobId, action.rollout?.evaluation?.jobId, ...action.dependsOn ?? []]) {
			if (id) {
				requestedIds.add(id);
			}
		}
		for (const id of [action.findingId, action.rollout?.evaluation?.findingId]) {
			if (id) {
				requestedFindingIds.add(id);
			}
		}
	}
	let jobs: AgentJob[];
	if (options.jobIds === undefined && requestedIds.size === 0 && requestedFindingIds.size === 0) {
		jobs = allJobs.sort(compareJobs).slice(-SAFETY_GOVERNOR_MAX_JOBS);
	} else {
		const selected = [...requestedIds].map(id => manager.getJob(id));
		if (selected.some(job => !isWorkflowJob(job))) {
			throw new SafetyGovernorInputError('Safety governance job references must reference CI remediation or test-first jobs.');
		}
		const findingIds = new Set([...selected.map(job => job.finding.id), ...requestedFindingIds]);
		jobs = allJobs.filter(job => findingIds.has(job.finding.id)).sort(compareJobs);
		if (jobs.length > SAFETY_GOVERNOR_MAX_JOBS) {
			throw new SafetyGovernorInputError(`Selected job history exceeds the ${SAFETY_GOVERNOR_MAX_JOBS}-job safety boundary.`);
		}
	}
	return buildSafetyGovernor({ jobs, actions });
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > SAFETY_GOVERNOR_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new SafetyGovernorInputError(`jobIds must be an array of at most ${SAFETY_GOVERNOR_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new SafetyGovernorInputError('jobIds must be unique.');
	}
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
