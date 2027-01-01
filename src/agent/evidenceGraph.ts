import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import {
	buildEvidenceGraph,
	EVIDENCE_GRAPH_MAX_JOBS,
	type EvidenceGraphPlan,
	type EvidenceKnowledgeSignal,
	type EvidenceRolloutSignal,
} from '../core/evidenceGraph';

export interface EvidenceGraphOptions {
	jobIds?: readonly string[];
	rollouts?: readonly EvidenceRolloutSignal[];
	knowledge?: readonly EvidenceKnowledgeSignal[];
}

export class EvidenceGraphInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'EvidenceGraphInputError';
	}
}

export function getEvidenceGraph(
	manager: AgentJobManager,
	options: EvidenceGraphOptions = {},
): EvidenceGraphPlan {
	const allJobs = manager.listJobs().filter(isWorkflowJob);
	if (options.jobIds !== undefined) {
		validateJobIds(options.jobIds);
	}
	const requestedIds = new Set<string>(options.jobIds ?? []);
	const requestedFindingIds = new Set<string>();
	for (const rollout of options.rollouts ?? []) {
		if (rollout.jobId) {
			requestedIds.add(rollout.jobId);
		}
		if (rollout.findingId) {
			requestedFindingIds.add(rollout.findingId);
		}
	}
	for (const item of options.knowledge ?? []) {
		for (const id of item.jobIds ?? []) {
			requestedIds.add(id);
		}
		for (const id of item.findingIds ?? []) {
			requestedFindingIds.add(id);
		}
	}
	let jobs: AgentJob[];
	if (options.jobIds === undefined && requestedIds.size === 0 && requestedFindingIds.size === 0) {
		jobs = allJobs.sort(compareJobs).slice(-EVIDENCE_GRAPH_MAX_JOBS);
	} else {
		const selected = [...requestedIds].map(id => manager.getJob(id));
		if (selected.some(job => !isWorkflowJob(job))) {
			throw new EvidenceGraphInputError('Evidence graph job references must reference CI remediation or test-first jobs.');
		}
		const findingIds = new Set([...selected.map(job => job.finding.id), ...requestedFindingIds]);
		jobs = allJobs.filter(job => findingIds.has(job.finding.id)).sort(compareJobs);
		if (jobs.length > EVIDENCE_GRAPH_MAX_JOBS) {
			throw new EvidenceGraphInputError(`Selected job history exceeds the ${EVIDENCE_GRAPH_MAX_JOBS}-job evidence boundary.`);
		}
	}
	return buildEvidenceGraph({
		jobs,
		...(options.rollouts ? { rollouts: options.rollouts } : {}),
		...(options.knowledge ? { knowledge: options.knowledge } : {}),
	});
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > EVIDENCE_GRAPH_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new EvidenceGraphInputError(`jobIds must be an array of at most ${EVIDENCE_GRAPH_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new EvidenceGraphInputError('jobIds must be unique.');
	}
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
