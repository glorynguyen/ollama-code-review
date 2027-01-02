import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerReviewTools } from './reviewTools';
import { registerContextTools } from './contextTools';
import { registerCommitTools } from './commitTools';
import { registerUtilityTools } from './scoreTools';
import { registerHandoffTools } from './handoffTools';
import { registerBrowserTools } from './browserTools';
import { registerImpactTools } from './impactTools';
import { registerFileTools } from './fileTools';
import { registerSembleTools } from './sembleTools';
import { registerJobTools } from './jobTools';
import { registerRegressionTriageTools } from './regressionTriageTools';
import { registerReviewFeedbackOptimizerTools } from './reviewFeedbackOptimizerTools';
import { registerReviewChangeSimulatorTools } from './reviewChangeSimulatorTools';
import { registerReviewRolloutPlannerTools } from './reviewRolloutPlannerTools';
import { registerReviewRolloutEvaluatorTools } from './reviewRolloutEvaluatorTools';
import { registerReviewKnowledgeStewardTools } from './reviewKnowledgeStewardTools';
import { registerReviewLoopOrchestratorTools } from './reviewLoopOrchestratorTools';
import { registerRemediationWorkflowOrchestratorTools } from './remediationWorkflowOrchestratorTools';
import { registerRemediationOutcomeLearnerTools } from './remediationOutcomeLearnerTools';
import { registerReviewOutcomeKnowledgeLoopTools } from './reviewOutcomeKnowledgeLoopTools';
import { registerSafetyGovernorTools } from './safetyGovernorTools';
import { registerEvidenceGraphTools } from './evidenceGraphTools';
import { registerDecisionAuditTools } from './decisionAuditTools';
import { registerRemediationPlaybookTools } from './remediationPlaybookTools';
import { registerRemediationRiskScoreTools } from './remediationRiskScoreTools';
import { registerRemediationPortfolioPlannerTools } from './remediationPortfolioPlannerTools';
import { mcpBridge } from '../context';
import type { AgentJobManager } from '../../core/agentJobs';
import type { EvaluationRunProvider } from '../../core/observability';

export interface RegisterAllToolsOptions {
	agentJobs?: AgentJobManager;
	getEvaluationRuns?: EvaluationRunProvider;
}

/**
 * Register all MCP tools on the server.
 * All tools return raw data only — no AI provider calls.
 */
export function registerAllTools(server: McpServer, options: RegisterAllToolsOptions = {}): void {
	const allowWriteTools = mcpBridge.getConfig().get<boolean>('mcp.allowWriteTools', false);
	registerReviewTools(server);       // get_staged_diff, get_commit_diff, get_file_content, get_branch_diff
	registerContextTools(server);      // get_review_context, get_review_prompt, *_review_bundle tools
	registerCommitTools(server, { allowSetCommitMessage: allowWriteTools });       // get_commit_prompt, get_commit_prompt_bundle
	registerUtilityTools(server);      // score_review, parse_findings, list_profiles, get_config
	registerHandoffTools(server);
	registerJobTools(server, options.agentJobs, allowWriteTools, options.getEvaluationRuns);
	registerRegressionTriageTools(server, options.agentJobs);
	registerReviewFeedbackOptimizerTools(server);
	registerReviewChangeSimulatorTools(server);
	registerReviewRolloutPlannerTools(server);
	registerReviewRolloutEvaluatorTools(server);
	registerReviewKnowledgeStewardTools(server);
	registerReviewLoopOrchestratorTools(server);
	registerRemediationWorkflowOrchestratorTools(server, options.agentJobs);
	registerRemediationOutcomeLearnerTools(server, options.agentJobs);
	registerReviewOutcomeKnowledgeLoopTools(server);
	registerSafetyGovernorTools(server, options.agentJobs);
	registerEvidenceGraphTools(server, options.agentJobs);
	registerDecisionAuditTools(server, options.agentJobs);
	registerRemediationPlaybookTools(server, options.agentJobs);
	registerRemediationRiskScoreTools(server, options.agentJobs);
	registerRemediationPortfolioPlannerTools(server, options.agentJobs);
	registerBrowserTools(server);      // get_workspace_repos
	registerImpactTools(server);       // get_impacted_files (Phase 3: Impact Graph Agent)
	if (allowWriteTools) {
		registerFileTools(server);         // write_file, update_file, delete_file
	}
	registerSembleTools(server);       // index_codebase, search_code, find_related_code, list_indexed_codebases, resolve_codebase_repository, get_code_search_status
}
