import type { AgentJob, AgentJobContext, AgentJobManager } from '../core/agentJobs';
import {
	parseSarifRemediation,
	type CiRemediationSkippedResult,
} from '../core/ciRemediation';

export const DEFAULT_CI_REMEDIATION_MAX_JOBS = 5;
export const MAX_CI_REMEDIATION_JOBS = 20;

export interface CiRemediationJobOptions {
	maxJobs?: number;
	includeNotes?: boolean;
}

export interface CiRemediationJobResult {
	jobs: AgentJob[];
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
		skipped: plan.skipped,
		totalFindings: plan.findings.length,
		omittedFindings: plan.findings.length - selected.length,
	};
}
