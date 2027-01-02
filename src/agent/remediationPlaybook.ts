import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import { buildRemediationOutcomeLearning, type RemediationOutcomeFinding } from '../core/remediationOutcomeLearner';
import { buildReviewOutcomeKnowledgeLoop, type ReviewOutcomeKnowledgeSignal } from '../core/reviewOutcomeKnowledgeLoop';
import {
	buildRemediationPlaybook,
	REMEDIATION_PLAYBOOK_MAX_JOBS,
	REMEDIATION_PLAYBOOK_MAX_PATTERNS,
	type RemediationPlaybookPattern,
	type RemediationPlaybookPlan,
	type RemediationPlaybookStrategy,
} from '../core/remediationPlaybook';

export interface RemediationPlaybookOptions {
	jobIds?: readonly string[];
	outcomes?: readonly ReviewOutcomeKnowledgeSignal[];
	evaluateRollout?: boolean;
}

export class RemediationPlaybookInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RemediationPlaybookInputError';
	}
}

export function getRemediationPlaybook(
	manager: AgentJobManager,
	options: RemediationPlaybookOptions = {},
): RemediationPlaybookPlan {
	const jobs = selectJobs(manager, options);
	const patterns = derivePatterns(jobs, options.outcomes);
	return buildRemediationPlaybook({
		patterns,
		evaluateRollout: options.evaluateRollout === true,
	});
}

export function selectJobs(manager: AgentJobManager, options: RemediationPlaybookOptions): AgentJob[] {
	const allJobs = manager.listJobs().filter(isWorkflowJob);
	if (options.jobIds !== undefined) {
		validateJobIds(options.jobIds);
	}
	const requestedIds = new Set<string>(options.jobIds ?? []);
	const requestedFindingIds = new Set<string>();
	for (const outcome of options.outcomes ?? []) {
		for (const id of outcome.jobIds ?? []) {
			requestedIds.add(id);
		}
		for (const id of outcome.findingIds ?? []) {
			requestedFindingIds.add(id);
		}
	}
	if (options.jobIds === undefined && requestedIds.size === 0 && requestedFindingIds.size === 0) {
		return allJobs.sort(compareJobs).slice(-REMEDIATION_PLAYBOOK_MAX_JOBS);
	}
	const selected = [...requestedIds].map(id => manager.getJob(id));
	if (selected.some(job => !isWorkflowJob(job))) {
		throw new RemediationPlaybookInputError('Playbook job references must reference CI remediation or test-first jobs.');
	}
	const findingIds = new Set([...selected.map(job => job.finding.id), ...requestedFindingIds]);
	const jobs = allJobs.filter(job => findingIds.has(job.finding.id)).sort(compareJobs);
	if (jobs.length > REMEDIATION_PLAYBOOK_MAX_JOBS) {
		throw new RemediationPlaybookInputError(`Selected job history exceeds the ${REMEDIATION_PLAYBOOK_MAX_JOBS}-job playbook boundary.`);
	}
	return jobs;
}

export function derivePatterns(jobs: readonly AgentJob[], outcomes: readonly ReviewOutcomeKnowledgeSignal[] | undefined): RemediationPlaybookPattern[] {
	const patterns: RemediationPlaybookPattern[] = [];
	const seen = new Set<string>();
	const add = (pattern: RemediationPlaybookPattern): void => {
		const key = pattern.findingIds?.[0] ?? pattern.id;
		if (!seen.has(key)) {
			seen.add(key);
			patterns.push(pattern);
		}
	};
	const remediation = buildRemediationOutcomeLearning({ jobs });
	for (const finding of remediation.findings.slice(0, REMEDIATION_PLAYBOOK_MAX_PATTERNS)) {
		add(fromFinding(finding, jobs));
	}
	if (outcomes) {
		const knowledge = buildReviewOutcomeKnowledgeLoop({ outcomes });
		for (const recommendation of knowledge.recommendations) {
			const outcome = knowledge.outcomes.find(item => item.id === recommendation.target.patternId);
			add({
				id: recommendation.id,
				strategy: recommendation.kind === 'manual_review' || recommendation.validation === 'manual_review' ? 'manual_review' : 'verify',
				validation: recommendation.validation,
				...(outcome?.findingIds ? { findingIds: outcome.findingIds } : {}),
				...(outcome?.jobIds ? { jobIds: outcome.jobIds } : {}),
				verifiedApplied: hasVerifiedApplied(outcome?.jobIds, jobs),
			});
		}
		for (const outcome of knowledge.outcomes) {
			if ((outcome.testFirstIncomplete ?? 0) > 0 || (outcome.postApplyFailed ?? 0) > 0) {
				add({
					id: `manual-${outcome.id}`,
					strategy: 'manual_review',
					validation: 'manual_review',
					...(outcome.findingIds ? { findingIds: outcome.findingIds } : {}),
					...(outcome.jobIds ? { jobIds: outcome.jobIds } : {}),
				});
			}
		}
	}
	return patterns.slice(0, REMEDIATION_PLAYBOOK_MAX_PATTERNS);
}

function fromFinding(finding: RemediationOutcomeFinding, jobs: readonly AgentJob[]): RemediationPlaybookPattern {
	const strategy: RemediationPlaybookStrategy = finding.recommendation === 'retry_with_approval'
		? 'retry'
		: finding.recommendation === 'test_first_with_approval'
			? 'test_first'
			: finding.recommendation === 'manual_review' ? 'manual_review' : 'monitor';
	return {
		id: finding.findingId,
		strategy,
		validation: finding.recommendation === 'manual_review' ? 'manual_review' : strategy === 'monitor' ? 'none' : 'explicit_approval',
		findingIds: [finding.findingId],
		jobIds: finding.jobIds,
		...(strategy !== 'test_first' ? { targetJobId: finding.latestJobId } : {}),
		verifiedApplied: isVerifiedAppliedById(finding.latestJobId, jobs),
	};
}

function hasVerifiedApplied(jobIds: readonly string[] | undefined, jobs: readonly AgentJob[]): boolean {
	const ids = new Set(jobIds ?? []);
	const candidates = jobs.filter(job => ids.has(job.id)).sort(compareJobs);
	const latest = candidates[candidates.length - 1];
	return latest ? isVerifiedApplied(latest) : false;
}

function isVerifiedAppliedById(jobId: string, jobs: readonly AgentJob[]): boolean {
	const job = jobs.find(candidate => candidate.id === jobId);
	return job ? isVerifiedApplied(job) : false;
}

function isVerifiedApplied(job: AgentJob): boolean {
	return job.status === 'applied'
		&& job.verification?.ran === true
		&& job.verification.passed === true
		&& !(job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)
		&& (!job.testFirst || (job.testFirst.preFix.ran === true && job.testFirst.preFix.passed === false
			&& job.testFirst.postFix?.ran === true && job.testFirst.postFix.passed === true));
}

function isWorkflowJob(job: AgentJob): boolean {
	return job.testFirst !== undefined || job.finding.id.startsWith('ci-');
}

function validateJobIds(jobIds: readonly string[]): void {
	if (!Array.isArray(jobIds) || jobIds.length > REMEDIATION_PLAYBOOK_MAX_JOBS
		|| jobIds.some(id => typeof id !== 'string' || !id.trim())) {
		throw new RemediationPlaybookInputError(`jobIds must be an array of at most ${REMEDIATION_PLAYBOOK_MAX_JOBS} non-empty job IDs.`);
	}
	if (new Set(jobIds).size !== jobIds.length) {
		throw new RemediationPlaybookInputError('jobIds must be unique.');
	}
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
