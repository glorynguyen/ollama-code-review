import type { AgentJob, AgentJobContext, AgentJobManager } from '../core/agentJobs';
import {
	parseSarifRemediation,
	type CiRemediationSkippedResult,
} from '../core/ciRemediation';
import { buildCiRemediationStatus, type CiRemediationStatus } from '../core/ciRemediationStatus';

export const DEFAULT_CI_REMEDIATION_MAX_JOBS = 5;
export const MAX_CI_REMEDIATION_JOBS = 20;

export interface CiRemediationJobOptions {
	maxJobs?: number;
	includeNotes?: boolean;
}

export interface CiRemediationJobResult {
	jobs: AgentJob[];
	jobIds: string[];
	skipped: CiRemediationSkippedResult[];
	totalFindings: number;
	omittedFindings: number;
}

export function createCiRemediationJobs(
	manager: AgentJobManager,
	sarif: unknown,
	context: AgentJobContext,
	options: CiRemediationJobOptions = {},
): CiRemediationJobResult {
	const maxJobs = options.maxJobs ?? DEFAULT_CI_REMEDIATION_MAX_JOBS;
	if (!Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > MAX_CI_REMEDIATION_JOBS) {
		throw new Error(`maxJobs must be an integer between 1 and ${MAX_CI_REMEDIATION_JOBS}.`);
	}
	const plan = parseSarifRemediation(sarif, { includeNotes: options.includeNotes });
	const selected = plan.findings.slice(0, maxJobs);
	const jobs = selected.map(finding => manager.createJob(finding, context));
	return {
		jobs,
		jobIds: jobs.map(job => job.id),
		skipped: plan.skipped,
		totalFindings: plan.findings.length,
		omittedFindings: plan.findings.length - selected.length,
	};
}

export function getCiRemediationStatus(manager: AgentJobManager, jobIds: readonly string[]): CiRemediationStatus {
	if (!Array.isArray(jobIds) || jobIds.length > MAX_CI_REMEDIATION_JOBS || jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new Error(`jobIds must be an array of at most ${MAX_CI_REMEDIATION_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new Error('jobIds must be unique.');
	}
	const jobs = jobIds.map(id => manager.getJob(id));
	if (jobs.some(job => job.testFirst || !job.finding.id.startsWith('ci-'))) {
		throw new Error('jobIds must reference CI remediation jobs without test-first metadata.');
	}
	const findingIds = new Set(jobs.map(job => job.finding.id));
	const history = typeof manager.listJobs === 'function'
		? manager.listJobs().filter(job => !job.testFirst && job.finding.id.startsWith('ci-') && findingIds.has(job.finding.id))
		: jobs;
	const historyIds = new Set(history.map(job => job.id));
	for (const job of jobs) {
		if (!historyIds.has(job.id)) {
			history.push(job);
		}
	}
	return buildCiRemediationStatus(jobs, history);
}
