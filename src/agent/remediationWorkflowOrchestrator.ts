import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import {
	buildRemediationWorkflowOrchestration,
	REMEDIATION_WORKFLOW_MAX_JOBS,
	type RemediationWorkflowOrchestratorPlan,
} from '../core/remediationWorkflowOrchestrator';
import type { RegressionTriageTrend } from '../core/regressionTriage';

export interface RemediationWorkflowOptions {
	jobIds?: readonly string[];
	trend?: RegressionTriageTrend;
	evaluateRollout?: boolean;
}

export class RemediationWorkflowInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RemediationWorkflowInputError';
	}
}

export function getRemediationWorkflowOrchestration(
	manager: AgentJobManager,
	options: RemediationWorkflowOptions = {},
): RemediationWorkflowOrchestratorPlan {
	const allJobs = manager.listJobs();
	let jobs: AgentJob[];
	if (options.jobIds === undefined) {
		jobs = allJobs
			.filter(isWorkflowJob)
			.sort(compareJobs)
			.slice(-REMEDIATION_WORKFLOW_MAX_JOBS);
	} else {
		validateJobIds(options.jobIds);
		const selected = options.jobIds.map(id => manager.getJob(id));
		if (selected.some(job => !isWorkflowJob(job))) {
			throw new RemediationWorkflowInputError('jobIds must reference CI remediation or test-first jobs.');
		}
		const findingIds = new Set(selected.map(job => job.finding.id));
		jobs = allJobs.filter(job => isWorkflowJob(job) && findingIds.has(job.finding.id));
		const included = new Set(jobs.map(job => job.id));
		for (const job of selected) {
			if (!included.has(job.id)) {
				jobs.push(job);
			}
		}
		jobs = jobs.sort(compareJobs).slice(-REMEDIATION_WORKFLOW_MAX_JOBS);
	}
	return buildRemediationWorkflowOrchestration({
		jobs,
		...(options.trend ? { trend: options.trend } : {}),
		...(options.evaluateRollout !== undefined ? { evaluateRollout: options.evaluateRollout } : {}),
	});
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > REMEDIATION_WORKFLOW_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new RemediationWorkflowInputError(`jobIds must be an array of at most ${REMEDIATION_WORKFLOW_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new RemediationWorkflowInputError('jobIds must be unique.');
	}
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
