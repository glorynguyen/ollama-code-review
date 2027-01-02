import type { AgentJobManager } from '../core/agentJobs';
import {
	buildRemediationPortfolio,
	type RemediationPortfolioCandidate,
	type RemediationPortfolioPlan,
} from '../core/remediationPortfolioPlanner';
import { getRemediationRiskScore, type RemediationRiskScoreOptions } from './remediationRiskScore';

export type RemediationPortfolioOptions = RemediationRiskScoreOptions;

export function getRemediationPortfolio(
	manager: AgentJobManager,
	options: RemediationPortfolioOptions = {},
): RemediationPortfolioPlan {
	const risk = getRemediationRiskScore(manager, options);
	const candidates: RemediationPortfolioCandidate[] = [];
	for (const item of risk.items) {
		if (item.kind !== 'playbook' || !item.stepType) {
			continue;
		}
		candidates.push({
			id: item.id,
			...(item.playbookId ? { playbookId: item.playbookId } : {}),
			type: item.stepType,
			riskScore: item.score,
			riskBand: item.band,
			attempts: item.attempts,
			dependencies: item.dependencies,
			validation: item.validation,
			approvalRequired: item.approvalRequired,
			manualReview: item.manualReview,
		});
	}
	return buildRemediationPortfolio({ candidates });
}
