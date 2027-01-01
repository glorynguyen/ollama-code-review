import type { EvidenceGraphNode, EvidenceGraphPlan, EvidenceNodeKind } from './evidenceGraph';
import type { SafetyActionDecision, SafetyGovernorPlan } from './safetyGovernor';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const DECISION_AUDIT_MAX_BOTTLENECKS = 20;
export const DECISION_AUDIT_MAX_MANUAL_GROUPS = 20;

export type DecisionAuditReasonCategory =
	| 'retry_ready' | 'test_first_ready' | 'apply_ready' | 'rollout_ready'
	| 'retry_blocked' | 'test_first_blocked' | 'apply_blocked' | 'rollout_blocked'
	| 'retry_manual' | 'test_first_manual' | 'apply_manual' | 'rollout_manual'
	| 'budget_exhausted' | 'dependency_blocked' | 'dependency_missing' | 'active_or_approval'
	| 'cancelled' | 'verification_failed' | 'verification_incomplete' | 'linkage_missing'
	| 'rollback_review' | 'evidence_incomplete' | 'manual_review' | 'complete';

export interface DecisionAuditAction {
	id: string;
	type: SafetyActionDecision['type'];
	decision: SafetyActionDecision['decision'];
	jobId?: string;
	findingId?: string;
	runId?: string;
	candidateId?: string;
	approvalRequired: boolean;
	reasonCategory: DecisionAuditReasonCategory;
	dependencies: string[];
}

export interface DecisionAuditBottleneck {
	id: string;
	source: 'safety' | 'graph';
	kind: 'approval' | 'blocked' | 'manual_review' | 'dependency' | 'evidence';
	actionId?: string;
	nodeId?: string;
	jobId?: string;
	findingId?: string;
	runId?: string;
	reasonCategory: DecisionAuditReasonCategory;
}

export interface DecisionAuditManualReviewGroup {
	category: DecisionAuditReasonCategory;
	count: number;
	actionIds: string[];
	nodeIds: string[];
}

export interface DecisionAuditEvidenceSummary {
	kind: EvidenceNodeKind;
	total: number;
	passed: number;
	failed: number;
	active: number;
	incomplete: number;
	approvalRequired: number;
	manualReview: number;
	cancelled: number;
}

export interface DecisionAuditMetrics {
	totalActions: number;
	allowWithApproval: number;
	blockedActions: number;
	manualActions: number;
	totalNodes: number;
	activeNodes: number;
	approvalRequiredNodes: number;
	manualNodes: number;
	failedNodes: number;
	cancelledNodes: number;
	bottlenecks: number;
	omittedBottlenecks: number;
	manualReviewCategories: number;
	omittedManualReviewGroups: number;
	omittedNodes: number;
	omittedEdges: number;
}

export interface DecisionAuditPlan {
	status: 'complete' | 'partial' | 'blocked' | 'approval_required' | 'manual_review';
	requiresApproval: boolean;
	dryRun: true;
	actions: DecisionAuditAction[];
	bottlenecks: DecisionAuditBottleneck[];
	manualReview: DecisionAuditManualReviewGroup[];
	evidence: DecisionAuditEvidenceSummary[];
	metrics: DecisionAuditMetrics;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		retry: false;
		testFirst: false;
		apply: false;
		rollout: false;
		knowledgeChange: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

export interface DecisionAuditInput {
	safety?: SafetyGovernorPlan;
	graph?: EvidenceGraphPlan;
}

interface ManualGroupBuilder {
	category: DecisionAuditReasonCategory;
	count: number;
	actionIds: Set<string>;
	nodeIds: Set<string>;
}

const NODE_KINDS: EvidenceNodeKind[] = ['review', 'remediation', 'verification', 'rollout', 'knowledge'];

export function buildDecisionAudit(input: DecisionAuditInput = {}): DecisionAuditPlan {
	const safetyActions = input.safety?.actions ?? [];
	const graphNodes = input.graph?.nodes ?? [];
	const actions = safetyActions.map(toAuditAction).filter((action): action is DecisionAuditAction => action !== undefined);
	const allBottlenecks = [
		...actions.map(toSafetyBottleneck),
		...graphNodes.map(toGraphBottleneck).filter((bottleneck): bottleneck is DecisionAuditBottleneck => bottleneck !== undefined),
	];
	const visibleBottlenecks = allBottlenecks.slice(0, DECISION_AUDIT_MAX_BOTTLENECKS);
	const manualGroups = buildManualGroups(allBottlenecks);
	const visibleManualGroups = manualGroups.slice(0, DECISION_AUDIT_MAX_MANUAL_GROUPS);
	const evidence = NODE_KINDS.map(kind => summarizeEvidence(kind, graphNodes));
	const metrics: DecisionAuditMetrics = {
		totalActions: actions.length,
		allowWithApproval: actions.filter(action => action.decision === 'allow_with_approval').length,
		blockedActions: actions.filter(action => action.decision === 'block').length,
		manualActions: actions.filter(action => action.decision === 'manual_review').length,
		totalNodes: graphNodes.length,
		activeNodes: graphNodes.filter(node => isActiveNode(node)).length,
		approvalRequiredNodes: graphNodes.filter(node => node.approvalRequired).length,
		manualNodes: graphNodes.filter(node => isManualNode(node)).length,
		failedNodes: graphNodes.filter(node => node.status === 'failed').length,
		cancelledNodes: graphNodes.filter(node => node.status === 'cancelled').length,
		bottlenecks: allBottlenecks.length,
		omittedBottlenecks: Math.max(0, allBottlenecks.length - DECISION_AUDIT_MAX_BOTTLENECKS),
		manualReviewCategories: manualGroups.length,
		omittedManualReviewGroups: Math.max(0, manualGroups.length - DECISION_AUDIT_MAX_MANUAL_GROUPS),
		omittedNodes: input.graph?.metrics.omittedNodes ?? 0,
		omittedEdges: input.graph?.metrics.omittedEdges ?? 0,
	};
	const hasManualReview = metrics.manualActions > 0 || metrics.manualNodes > 0;
	const hasApproval = metrics.allowWithApproval > 0 || metrics.approvalRequiredNodes > 0;
	const hasBlock = metrics.blockedActions > 0;
	const hasPartial = metrics.activeNodes > 0 || graphNodes.some(node => node.status === 'not_run' || node.status === 'insufficient_evidence') || metrics.omittedNodes > 0 || metrics.omittedEdges > 0 || (actions.length === 0 && graphNodes.length === 0);
	const status = hasManualReview ? 'manual_review' : hasApproval ? 'approval_required' : hasBlock ? 'blocked' : hasPartial ? 'partial' : 'complete';
	const requiresApproval = hasManualReview || hasApproval;
	return {
		status,
		requiresApproval,
		dryRun: true,
		actions,
		bottlenecks: visibleBottlenecks,
		manualReview: visibleManualGroups,
		evidence,
		metrics,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			testFirst: false,
			apply: false,
			rollout: false,
			knowledgeChange: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

export function formatDecisionAuditSummary(plan: DecisionAuditPlan): string {
	const lines = [
		'## Agentic Review Decision Audit',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate decisions',
		'',
		`- Actions: ${plan.metrics.totalActions} | Allow with approval: ${plan.metrics.allowWithApproval} | Blocked: ${plan.metrics.blockedActions} | Manual: ${plan.metrics.manualActions}`,
		`- Nodes: ${plan.metrics.totalNodes} | Active: ${plan.metrics.activeNodes} | Approval: ${plan.metrics.approvalRequiredNodes} | Manual: ${plan.metrics.manualNodes} | Failed: ${plan.metrics.failedNodes} | Cancelled: ${plan.metrics.cancelledNodes}`,
		`- Bottlenecks: ${plan.metrics.bottlenecks} | Manual-review categories: ${plan.metrics.manualReviewCategories} | Omitted: ${plan.metrics.omittedBottlenecks} bottlenecks / ${plan.metrics.omittedManualReviewGroups} groups`,
	];
	if (plan.actions.length > 0) {
		lines.push('', '### Action decisions', '');
		for (const action of plan.actions) {
			lines.push(`- **${escapeText(action.id)}** (\`${action.type}\`): \`${action.decision}\` | ${action.reasonCategory}`);
		}
	}
	if (plan.bottlenecks.length > 0) {
		lines.push('', '### Bottlenecks', '');
		for (const bottleneck of plan.bottlenecks) {
			lines.push(`- **${escapeText(bottleneck.id)}** (\`${bottleneck.source}\`, \`${bottleneck.kind}\`): ${bottleneck.reasonCategory}`);
		}
	}
	if (plan.manualReview.length > 0) {
		lines.push('', '### Manual-review categories', '');
		for (const group of plan.manualReview) {
			lines.push(`- **${group.category}**: ${group.count}`);
		}
	}
	lines.push('', '### Evidence summary', '');
	for (const item of plan.evidence) {
		lines.push(`- **${item.kind}**: ${item.total} total | ${item.passed} passed | ${item.failed} failed | ${item.active} active | ${item.incomplete} incomplete | ${item.approvalRequired} approval | ${item.manualReview} manual | ${item.cancelled} cancelled`);
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Test-first: no',
		'- Apply: no',
		'- Rollout: no',
		'- Knowledge changes: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only decision audit: no action, graph node, rollout, or knowledge change was executed.',
	);
	return lines.join('\n');
}

function toAuditAction(action: SafetyActionDecision): DecisionAuditAction | undefined {
	const id = normalizeId(action.id);
	if (!id) {
		return undefined;
	}
	return {
		id,
		type: action.type,
		decision: action.decision,
		...(normalizeId(action.jobId) ? { jobId: action.jobId } : {}),
		...(normalizeId(action.findingId) ? { findingId: action.findingId } : {}),
		...(normalizeId(action.runId) ? { runId: action.runId } : {}),
		...(normalizeId(action.candidateId) ? { candidateId: action.candidateId } : {}),
		approvalRequired: action.requiresApproval,
		reasonCategory: categorizeAction(action),
		dependencies: (action.dependsOn ?? []).map(normalizeId).filter((value): value is string => value !== undefined),
	};
}

function toSafetyBottleneck(action: DecisionAuditAction): DecisionAuditBottleneck {
	const category = action.reasonCategory;
	const kind = action.decision === 'allow_with_approval' ? 'approval' : action.decision === 'block' ? category.startsWith('dependency') ? 'dependency' : 'blocked' : 'manual_review';
	return {
		id: auditId('safety', action.id),
		source: 'safety',
		kind,
		actionId: action.id,
		...(action.jobId ? { jobId: action.jobId } : {}),
		...(action.findingId ? { findingId: action.findingId } : {}),
		...(action.runId ? { runId: action.runId } : {}),
		reasonCategory: category,
	};
}

function toGraphBottleneck(node: EvidenceGraphNode): DecisionAuditBottleneck | undefined {
	if (!node.approvalRequired && !isBottleneckNode(node)) {
		return undefined;
	}
	const category = categorizeNode(node);
	const kind = category === 'dependency_blocked' || category === 'dependency_missing'
		? 'dependency'
		: isManualNode(node)
			? 'manual_review'
			: node.status === 'approval_required' || node.status === 'promote'
				? 'approval'
				: node.status === 'failed' || node.status === 'cancelled'
					? 'blocked'
					: node.approvalRequired ? 'approval' : 'evidence';
	const nodeId = normalizeId(node.id);
	if (!nodeId) {
		return undefined;
	}
	return {
		id: auditId('graph', node.id),
		source: 'graph',
		kind,
		nodeId,
		...(normalizeId(node.jobId) ? { jobId: node.jobId } : {}),
		...(normalizeId(node.findingId) ? { findingId: node.findingId } : {}),
		...(normalizeId(node.runId) ? { runId: node.runId } : {}),
		reasonCategory: category,
	};
}

function categorizeAction(action: SafetyActionDecision): DecisionAuditReasonCategory {
	if (action.decision === 'allow_with_approval') {
		return `${action.type}_ready` as DecisionAuditReasonCategory;
	}
	const reason = action.reason.toLowerCase();
	if (action.decision === 'manual_review') {
		if (reason.includes('verification') || reason.includes('test-first')) {
			return 'verification_failed';
		}
		return `${action.type}_manual` as DecisionAuditReasonCategory;
	}
	if (reason.includes('budget')) {
		return 'budget_exhausted';
	}
	if (reason.includes('dependenc')) {
		return reason.includes('not available') ? 'dependency_missing' : 'dependency_blocked';
	}
	if (reason.includes('cancelled')) {
		return 'cancelled';
	}
	if (reason.includes('requires a job waiting for the existing explicit approval flow')) {
		return `${action.type}_blocked` as DecisionAuditReasonCategory;
	}
	if (reason.includes('active') || reason.includes('running') || reason.includes('approval')) {
		return 'active_or_approval';
	}
	if (reason.includes('verification')) {
		return 'verification_failed';
	}
	return `${action.type}_blocked` as DecisionAuditReasonCategory;
}

function categorizeNode(node: EvidenceGraphNode): DecisionAuditReasonCategory {
	if (node.status === 'passed' || node.status === 'completed' || node.status === 'continue') {
		return 'complete';
	}
	if (node.status === 'promote') {
		return 'rollout_ready';
	}
	if (node.status === 'rollback_review') {
		return 'rollback_review';
	}
	if (node.status === 'cancelled') {
		return 'cancelled';
	}
	if (node.status === 'approval_required' || node.status === 'running') {
		return 'active_or_approval';
	}
	if (node.status === 'failed') {
		return node.kind === 'verification' ? 'verification_failed' : 'manual_review';
	}
	if (node.status === 'manual_review') {
		const reason = node.reason?.toLowerCase() ?? '';
		return reason.includes('linkage') || reason.includes('not present') ? 'linkage_missing' : 'manual_review';
	}
	if (node.status === 'pending' || node.status === 'not_run' || node.status === 'insufficient_evidence') {
		return node.validation === 'manual_review' ? 'verification_incomplete' : 'evidence_incomplete';
	}
	return 'manual_review';
}

function isBottleneckNode(node: EvidenceGraphNode): boolean {
	return node.status === 'failed' || node.status === 'cancelled' || node.status === 'manual_review'
		|| node.status === 'pending' || node.status === 'not_run' || node.status === 'running'
		|| node.status === 'insufficient_evidence' || node.status === 'rollback_review';
}

function isActiveNode(node: EvidenceGraphNode): boolean {
	return node.status === 'running' || node.status === 'pending' || node.status === 'approval_required';
}

function isManualNode(node: EvidenceGraphNode): boolean {
	return node.status === 'manual_review' || node.validation === 'manual_review';
}

function buildManualGroups(bottlenecks: readonly DecisionAuditBottleneck[]): DecisionAuditManualReviewGroup[] {
	const groups = new Map<DecisionAuditReasonCategory, ManualGroupBuilder>();
	for (const bottleneck of bottlenecks) {
		if (!isManualCategory(bottleneck)) {
			continue;
		}
		const group = groups.get(bottleneck.reasonCategory) ?? {
			category: bottleneck.reasonCategory,
			count: 0,
			actionIds: new Set<string>(),
			nodeIds: new Set<string>(),
		};
		group.count += 1;
		if (bottleneck.actionId) {
			group.actionIds.add(bottleneck.actionId);
		}
		if (bottleneck.nodeId) {
			group.nodeIds.add(bottleneck.nodeId);
		}
		groups.set(bottleneck.reasonCategory, group);
	}
	return [...groups.values()]
		.map(group => ({
			category: group.category,
			count: group.count,
			actionIds: [...group.actionIds].sort(),
			nodeIds: [...group.nodeIds].sort(),
		}))
		.sort((left, right) => right.count - left.count || left.category.localeCompare(right.category));
}

function isManualCategory(bottleneck: DecisionAuditBottleneck): boolean {
	return bottleneck.kind === 'manual_review'
		|| ['verification_failed', 'verification_incomplete', 'rollback_review', 'linkage_missing', 'manual_review', 'retry_manual', 'test_first_manual', 'apply_manual', 'rollout_manual'].includes(bottleneck.reasonCategory);
}

function summarizeEvidence(kind: EvidenceNodeKind, nodes: readonly EvidenceGraphNode[]): DecisionAuditEvidenceSummary {
	const selected = nodes.filter(node => node.kind === kind);
	return {
		kind,
		total: selected.length,
		passed: selected.filter(node => node.status === 'passed' || node.status === 'completed' || node.status === 'continue').length,
		failed: selected.filter(node => node.status === 'failed').length,
		active: selected.filter(isActiveNode).length,
		incomplete: selected.filter(node => node.status === 'not_run' || node.status === 'insufficient_evidence').length,
		approvalRequired: selected.filter(node => node.approvalRequired).length,
		manualReview: selected.filter(isManualNode).length,
		cancelled: selected.filter(node => node.status === 'cancelled').length,
	};
}

function auditId(source: 'safety' | 'graph', id: string): string {
	return `audit-${source}-${hashText(`${source}:${id}`)}`;
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function hashText(value: string): string {
	let hash = 2166136261;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, '0');
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
