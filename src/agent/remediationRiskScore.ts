import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import { buildRemediationOutcomeLearning, type RemediationOutcomeFinding } from '../core/remediationOutcomeLearner';
import { buildRemediationPlaybook } from '../core/remediationPlaybook';
import {
	buildRemediationRiskScore,
	type RemediationRiskPattern,
	type RemediationRiskPlan,
} from '../core/remediationRiskScore';
import {
	buildReviewOutcomeKnowledgeLoop,
	type ReviewOutcomeKnowledgeLoopPlan,
	type ReviewOutcomeKnowledgePattern,
} from '../core/reviewOutcomeKnowledgeLoop';
import type { RemediationPlaybookStep } from '../core/remediationPlaybook';
import { derivePatterns, selectJobs, type RemediationPlaybookOptions } from './remediationPlaybook';

export type RemediationRiskScoreOptions = RemediationPlaybookOptions;

export function getRemediationRiskScore(
	manager: AgentJobManager,
	options: RemediationRiskScoreOptions = {},
): RemediationRiskPlan {
	const jobs = selectJobs(manager, options);
	const playbook = buildRemediationPlaybook({
		patterns: derivePatterns(jobs, options.outcomes),
		evaluateRollout: options.evaluateRollout === true,
	});
	const remediation = buildRemediationOutcomeLearning({ jobs });
	const knowledge = options.outcomes ? buildReviewOutcomeKnowledgeLoop({ outcomes: options.outcomes }) : undefined;
	const patterns: RemediationRiskPattern[] = [
		...remediation.findings.map(finding => fromFinding(finding, jobs)),
		...playbook.steps.map(step => fromPlaybookStep(step, remediation.findings, knowledge, jobs)),
	];
	return buildRemediationRiskScore({ patterns });
}

function fromFinding(finding: RemediationOutcomeFinding, jobs: readonly AgentJob[]): RemediationRiskPattern {
	const outcomes = Math.max(1, finding.attempts);
	const recovered = finding.recovered ? 1 : 0;
	return {
		id: finding.findingId,
		kind: 'finding',
		...(finding.failureStage ? { failureStage: finding.failureStage } : {}),
		attempts: finding.attempts,
		outcomes,
		recovered,
		recurring: Math.max(0, outcomes - recovered),
		testFirstComplete: finding.testFirst.complete ? 1 : 0,
		testFirstIncomplete: finding.testFirst.complete ? 0 : 1,
		preApplyPassed: finding.verification.preApplyPassed,
		preApplyFailed: finding.verification.preApplyFailed,
		postApplyPassed: finding.verification.postApplyPassed,
		postApplyFailed: finding.verification.postApplyFailed,
		dependencies: [],
		validation: finding.recommendation === 'manual_review' ? 'manual_review' : finding.recommendation === 'monitor' ? 'none' : 'explicit_approval',
		approvalRequired: finding.requiresApproval,
		manualReview: finding.recommendation === 'manual_review',
		verifiedApplied: isVerifiedAppliedById(finding.latestJobId, jobs),
	};
}

function fromPlaybookStep(
	step: RemediationPlaybookStep,
	findings: readonly RemediationOutcomeFinding[],
	knowledge: ReviewOutcomeKnowledgeLoopPlan | undefined,
	jobs: readonly AgentJob[],
): RemediationRiskPattern {
	const finding = step.findingIds.length > 0 ? findings.find(item => item.findingId === step.findingIds[0]) : undefined;
	const outcome = findKnowledgeOutcome(step.patternId, knowledge);
	const outcomes = finding ? Math.max(1, finding.attempts) : outcome?.total ?? 1;
	const recovered = finding ? finding.recovered ? 1 : 0 : outcome?.resolved ?? 0;
	return {
		id: step.id,
		kind: 'playbook',
		playbookId: step.patternId,
		stepType: step.type,
		...(finding?.failureStage ? { failureStage: finding.failureStage } : {}),
		...(finding ? { attempts: finding.attempts } : {}),
		outcomes,
		recovered,
		recurring: Math.max(0, outcomes - recovered),
		testFirstComplete: finding ? finding.testFirst.complete ? 1 : 0 : outcome?.testFirstComplete,
		testFirstIncomplete: finding ? finding.testFirst.complete ? 0 : 1 : outcome?.testFirstIncomplete,
		...(finding ? {
			preApplyPassed: finding.verification.preApplyPassed,
			preApplyFailed: finding.verification.preApplyFailed,
		} : {}),
		postApplyPassed: finding ? finding.verification.postApplyPassed : outcome?.postApplyPassed,
		postApplyFailed: finding ? finding.verification.postApplyFailed : outcome?.postApplyFailed,
		dependencies: step.dependsOn,
		validation: step.validation,
		approvalRequired: step.approvalRequired,
		manualReview: step.validation === 'manual_review',
		verifiedApplied: finding ? isVerifiedAppliedById(finding.latestJobId, jobs) : hasLatestVerifiedApplied(outcome?.jobIds, jobs),
	};
}

function findKnowledgeOutcome(
	patternId: string,
	knowledge: ReviewOutcomeKnowledgeLoopPlan | undefined,
): ReviewOutcomeKnowledgePattern | undefined {
	if (!knowledge) {
		return undefined;
	}
	const recommendation = knowledge.recommendations.find(item => item.id === patternId);
	const outcomeId = recommendation?.target.patternId ?? patternId;
	return knowledge.outcomes.find(item => item.id === outcomeId);
}

function hasLatestVerifiedApplied(jobIds: readonly string[] | undefined, jobs: readonly AgentJob[]): boolean {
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

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}
