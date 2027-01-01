import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import { buildDecisionAudit, type DecisionAuditPlan } from '../core/decisionAudit';
import { getSafetyGovernance, SafetyGovernorInputError, type SafetyGovernorOptions } from './safetyGovernor';
import { SAFETY_GOVERNOR_MAX_JOBS } from '../core/safetyGovernor';
import { getEvidenceGraph, type EvidenceGraphOptions } from './evidenceGraph';

export type DecisionAuditOptions = SafetyGovernorOptions & EvidenceGraphOptions;

export function getDecisionAudit(
	manager: AgentJobManager,
	options: DecisionAuditOptions = {},
): DecisionAuditPlan {
	if (options.jobIds !== undefined) {
		if (!Array.isArray(options.jobIds) || options.jobIds.length > SAFETY_GOVERNOR_MAX_JOBS
			|| options.jobIds.some(id => typeof id !== 'string' || !id.trim())) {
			throw new SafetyGovernorInputError(`jobIds must be an array of at most ${SAFETY_GOVERNOR_MAX_JOBS} non-empty job IDs.`);
		}
		if (new Set(options.jobIds).size !== options.jobIds.length) {
			throw new SafetyGovernorInputError('jobIds must be unique.');
		}
	}
	const jobIds = collectJobReferences(manager, options);
	const shared = jobIds === undefined ? {} : { jobIds };
	const safety = getSafetyGovernance(manager, {
		...shared,
		...(options.actions ? { actions: options.actions } : {}),
	});
	const graph = getEvidenceGraph(manager, {
		...shared,
		...(options.rollouts ? { rollouts: options.rollouts } : {}),
		...(options.knowledge ? { knowledge: options.knowledge } : {}),
	});
	return buildDecisionAudit({ safety, graph });
}

function collectJobReferences(manager: AgentJobManager, options: DecisionAuditOptions): readonly string[] | undefined {
	const allJobs = manager.listJobs().filter(isWorkflowJob);
	const jobIds = new Set<string>(options.jobIds ?? []);
	const findingIds = new Set<string>();
	for (const action of options.actions ?? []) {
		if (action.jobId) {
			jobIds.add(action.jobId);
		}
		if (action.findingId) {
			findingIds.add(action.findingId);
		}
		if (action.rollout?.evaluation?.jobId) {
			jobIds.add(action.rollout.evaluation.jobId);
		}
		if (action.rollout?.evaluation?.findingId) {
			findingIds.add(action.rollout.evaluation.findingId);
		}
		for (const id of action.dependsOn ?? []) {
			jobIds.add(id);
		}
	}
	for (const rollout of options.rollouts ?? []) {
		if (rollout.jobId) {
			jobIds.add(rollout.jobId);
		}
		if (rollout.findingId) {
			findingIds.add(rollout.findingId);
		}
	}
	for (const item of options.knowledge ?? []) {
		for (const id of item.jobIds ?? []) {
			jobIds.add(id);
		}
		for (const id of item.findingIds ?? []) {
			findingIds.add(id);
		}
		if (item.patternId) {
			findingIds.add(item.patternId);
		}
	}
	for (const job of allJobs) {
		if (findingIds.has(job.finding.id) || findingIds.has(job.id)) {
			jobIds.add(job.id);
		}
	}
	if (options.jobIds === undefined && jobIds.size === 0) {
		return undefined;
	}
	return [...jobIds];
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}
