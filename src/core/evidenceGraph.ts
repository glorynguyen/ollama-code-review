import { type AgentJob, type AgentJobStatus } from './agentJobs';
import { isCiRemediationUnsuccessfulStatus } from './ciRemediationFeedback';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const EVIDENCE_GRAPH_MAX_JOBS = 20;
export const EVIDENCE_GRAPH_MAX_ROLLOUTS = 20;
export const EVIDENCE_GRAPH_MAX_KNOWLEDGE = 20;
export const EVIDENCE_GRAPH_MAX_REFERENCES = 20;
export const EVIDENCE_GRAPH_MAX_NODES = 100;
export const EVIDENCE_GRAPH_MAX_EDGES = 200;

export type EvidenceNodeKind = 'review' | 'remediation' | 'verification' | 'rollout' | 'knowledge';
export type EvidenceNodeStatus = 'running' | 'pending' | 'passed' | 'failed' | 'cancelled' | 'approval_required' | 'manual_review' | 'promote' | 'continue' | 'rollback_review' | 'insufficient_evidence' | 'not_run' | 'completed';
export type EvidenceValidation = 'none' | 'explicit_approval' | 'benchmark' | 'manual_review';

export interface EvidenceRolloutSignal {
	runId: string;
	jobId?: string;
	findingId?: string;
	candidateId?: string;
	status: 'completed' | 'running' | 'failed' | 'cancelled';
	decision: 'continue' | 'promote' | 'rollback_review' | 'manual_review' | 'insufficient_evidence';
	sampleSize?: number;
	totalExpected?: number;
}

export interface EvidenceKnowledgeSignal {
	id: string;
	patternId?: string;
	findingIds?: readonly string[];
	jobIds?: readonly string[];
	kind: 'knowledge' | 'rule' | 'manual_review';
	validation: 'benchmark' | 'manual_review';
	status?: 'approval_required' | 'manual_review' | 'none';
}

export interface EvidenceGraphInput {
	jobs?: readonly AgentJob[];
	rollouts?: readonly EvidenceRolloutSignal[];
	knowledge?: readonly EvidenceKnowledgeSignal[];
}

export interface EvidenceGraphNode {
	id: string;
	kind: EvidenceNodeKind;
	status: EvidenceNodeStatus;
	findingId?: string;
	jobId?: string;
	runId?: string;
	candidateId?: string;
	patternId?: string;
	approvalRequired: boolean;
	validation: EvidenceValidation;
	dependencies: string[];
	metrics?: {
		attempts?: number;
		verificationPassed?: number;
		verificationFailed?: number;
		testFirstComplete?: number;
		testFirstIncomplete?: number;
		postApplyPassed?: number;
		postApplyFailed?: number;
		sampleSize?: number;
		totalExpected?: number;
	};
	reason?: string;
}

export interface EvidenceGraphEdge {
	id: string;
	source: string;
	target: string;
	kind: 'remediation' | 'verification' | 'rollout' | 'knowledge';
}

export interface EvidenceGraphMetrics {
	reviews: number;
	remediations: number;
	verifications: number;
	rollouts: number;
	knowledge: number;
	nodes: number;
	edges: number;
	active: number;
	approvalRequired: number;
	manualReview: number;
	failed: number;
	cancelled: number;
	omittedNodes: number;
	omittedEdges: number;
}

export interface EvidenceGraphPlan {
	status: 'complete' | 'partial' | 'approval_required' | 'manual_review';
	requiresApproval: boolean;
	dryRun: true;
	nodes: EvidenceGraphNode[];
	edges: EvidenceGraphEdge[];
	metrics: EvidenceGraphMetrics;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		retry: false;
		apply: false;
		rollout: false;
		knowledgeChange: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

interface MutableNode extends EvidenceGraphNode {
	dependencies: string[];
}

const JOB_STATUSES = new Set<AgentJobStatus>([
	'queued', 'running', 'applied', 'no_fix', 'verification_failed', 'post_apply_verification_failed',
	'verification_unavailable', 'approval_required', 'approval_denied', 'apply_unavailable', 'cancelled', 'error',
]);
const ROLLOUT_STATUSES = new Set(['completed', 'running', 'failed', 'cancelled']);
const ROLLOUT_DECISIONS = new Set(['continue', 'promote', 'rollback_review', 'manual_review', 'insufficient_evidence']);
const KNOWLEDGE_KINDS = new Set(['knowledge', 'rule', 'manual_review']);
const KNOWLEDGE_STATUSES = new Set(['approval_required', 'manual_review', 'none']);

export function buildEvidenceGraph(input: EvidenceGraphInput = {}): EvidenceGraphPlan {
	const jobs = normalizeJobs(input.jobs);
	const rollouts = normalizeRollouts(input.rollouts);
	const knowledge = normalizeKnowledge(input.knowledge);
	const nodes = new Map<string, MutableNode>();
	const edges = new Map<string, EvidenceGraphEdge>();
	const historyByFinding = new Map<string, AgentJob[]>();
	for (const job of jobs) {
		const history = historyByFinding.get(job.finding.id) ?? [];
		history.push(job);
		historyByFinding.set(job.finding.id, history);
	}

	for (const [findingId, history] of [...historyByFinding.entries()].sort(([left], [right]) => left.localeCompare(right))) {
		const reviewId = nodeId('review', findingId);
		const reviewStatus = getReviewStatus(history);
		const approvalRequired = history.some(job => job.status === 'approval_required');
		addNode(nodes, {
			id: reviewId,
			kind: 'review',
			status: reviewStatus,
			findingId,
			approvalRequired,
			validation: approvalRequired ? 'explicit_approval' : reviewStatus === 'failed' || reviewStatus === 'cancelled' ? 'manual_review' : 'none',
			dependencies: [],
			metrics: aggregateJobMetrics(history),
		});
		for (const job of history) {
			const remediationId = nodeId('remediation', job.id);
			const status = getJobStatus(job);
			addNode(nodes, {
				id: remediationId,
				kind: 'remediation',
				status,
				findingId: job.finding.id,
				jobId: job.id,
				approvalRequired: job.status === 'approval_required',
				validation: job.status === 'approval_required' ? 'explicit_approval' : status === 'failed' || status === 'cancelled' ? 'manual_review' : 'none',
				dependencies: [reviewId],
				metrics: aggregateJobMetrics([job]),
			});
			addEdge(edges, reviewId, remediationId, 'remediation');
			const verificationId = nodeId('verification', job.id);
			const verificationStatus = getVerificationStatus(job);
			addNode(nodes, {
				id: verificationId,
				kind: 'verification',
				status: verificationStatus,
				findingId: job.finding.id,
				jobId: job.id,
				approvalRequired: false,
				validation: verificationStatus === 'failed' ? 'manual_review' : 'none',
				dependencies: [remediationId],
				metrics: aggregateJobMetrics([job]),
				...(verificationStatus === 'not_run' ? { reason: 'Verification evidence is not available.' } : {}),
				...(verificationStatus === 'pending' ? { reason: 'Verification evidence is incomplete.' } : {}),
				...(verificationStatus === 'failed' ? { reason: 'Verification evidence requires manual review.' } : {}),
			});
			addEdge(edges, remediationId, verificationId, 'verification');
		}
	}

	for (const rollout of rollouts) {
		const rolloutNodeId = nodeId('rollout', rollout.runId);
		const dependencies: string[] = [];
		let missingDependency = false;
		if (rollout.jobId) {
			const dependency = nodeId('remediation', rollout.jobId);
			dependencies.push(dependency);
			if (nodes.has(dependency)) {
				addEdge(edges, dependency, rolloutNodeId, 'rollout');
			} else {
				missingDependency = true;
			}
		}
		if (rollout.findingId) {
			const dependency = nodeId('review', rollout.findingId);
			dependencies.push(dependency);
			if (nodes.has(dependency)) {
				addEdge(edges, dependency, rolloutNodeId, 'rollout');
			} else {
				missingDependency = true;
			}
		}
		if (!rollout.jobId && !rollout.findingId) {
			missingDependency = true;
		}
		const status = getRolloutStatus(rollout);
		const incompleteEvidence = rollout.status === 'running' || rollout.decision === 'insufficient_evidence';
		const approvalRequired = missingDependency || incompleteEvidence || rollout.decision !== 'continue' || rollout.status === 'failed' || rollout.status === 'cancelled';
		addNode(nodes, {
			id: rolloutNodeId,
			kind: 'rollout',
			status: missingDependency ? 'manual_review' : status,
			runId: rollout.runId,
			...(rollout.jobId ? { jobId: rollout.jobId } : {}),
			...(rollout.findingId ? { findingId: rollout.findingId } : {}),
			...(rollout.candidateId ? { candidateId: rollout.candidateId } : {}),
			approvalRequired,
			validation: missingDependency || incompleteEvidence || rollout.decision === 'rollback_review' || rollout.decision === 'manual_review' || rollout.decision === 'insufficient_evidence' || rollout.status === 'failed' || rollout.status === 'cancelled' ? 'manual_review' : 'benchmark',
			dependencies: [...new Set(dependencies)],
			metrics: {
				...(rollout.sampleSize !== undefined ? { sampleSize: rollout.sampleSize } : {}),
				...(rollout.totalExpected !== undefined ? { totalExpected: rollout.totalExpected } : {}),
			},
			...(missingDependency ? { reason: 'Rollout reference is not present in bounded graph history.' } : {}),
		});
	}

	for (const item of knowledge) {
		const knowledgeNodeId = nodeId('knowledge', item.id);
		const dependencies: string[] = [];
		let missingDependency = false;
		for (const findingId of item.findingIds ?? []) {
			const dependency = nodeId('review', findingId);
			dependencies.push(dependency);
			if (nodes.has(dependency)) {
				addEdge(edges, dependency, knowledgeNodeId, 'knowledge');
			} else {
				missingDependency = true;
			}
		}
		for (const jobId of item.jobIds ?? []) {
			const dependency = nodeId('remediation', jobId);
			dependencies.push(dependency);
			if (nodes.has(dependency)) {
				addEdge(edges, dependency, knowledgeNodeId, 'knowledge');
			} else {
				missingDependency = true;
			}
		}
		if (item.patternId) {
			const reviewDependency = nodeId('review', item.patternId);
			const remediationDependency = nodeId('remediation', item.patternId);
			const dependency = nodes.has(reviewDependency) ? reviewDependency : nodes.has(remediationDependency) ? remediationDependency : item.patternId;
			dependencies.push(dependency);
			if (dependency === reviewDependency || dependency === remediationDependency) {
				addEdge(edges, dependency, knowledgeNodeId, 'knowledge');
			} else {
				missingDependency = true;
			}
		}
		if (dependencies.length === 0) {
			missingDependency = true;
		}
		const baseStatus = item.kind === 'manual_review' || item.validation === 'manual_review'
			? 'manual_review'
			: item.status ?? (item.validation === 'benchmark' ? 'approval_required' : 'completed');
		const status = missingDependency ? 'manual_review' : baseStatus === 'none' ? 'completed' : baseStatus;
		addNode(nodes, {
			id: knowledgeNodeId,
			kind: 'knowledge',
			status,
			...(item.patternId ? { patternId: item.patternId } : {}),
			approvalRequired: missingDependency || status === 'approval_required' || status === 'manual_review',
			validation: missingDependency ? 'manual_review' : item.validation,
			dependencies: [...new Set(dependencies)],
			...(missingDependency ? { reason: 'Knowledge recommendation has no complete stable evidence linkage.' } : {}),
		});
	}

	const allNodes = [...nodes.values()];
	const omittedNodes = Math.max(0, allNodes.length - EVIDENCE_GRAPH_MAX_NODES);
	const visibleNodes = allNodes.slice(0, EVIDENCE_GRAPH_MAX_NODES);
	const visibleIds = new Set(visibleNodes.map(node => node.id));
	const allEdges = [...edges.values()].filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target));
	const omittedEdges = Math.max(0, allEdges.length - EVIDENCE_GRAPH_MAX_EDGES);
	const visibleEdges = allEdges.slice(0, EVIDENCE_GRAPH_MAX_EDGES);
	const metrics = buildMetrics(visibleNodes, visibleEdges, omittedNodes, omittedEdges);
	const hasManualReview = visibleNodes.some(node => node.status === 'manual_review' || node.validation === 'manual_review');
	const hasApproval = visibleNodes.some(node => node.approvalRequired);
	const hasPartial = visibleNodes.length === 0 || visibleNodes.some(node => node.status === 'running' || node.status === 'pending' || node.status === 'not_run' || node.status === 'insufficient_evidence') || omittedNodes > 0 || omittedEdges > 0;
	const status = hasManualReview ? 'manual_review' : hasApproval ? 'approval_required' : hasPartial ? 'partial' : 'complete';
	const requiresApproval = hasManualReview || hasApproval;
	return {
		status,
		requiresApproval,
		dryRun: true,
		nodes: visibleNodes,
		edges: visibleEdges,
		metrics,
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			retry: false,
			apply: false,
			rollout: false,
			knowledgeChange: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

export function formatEvidenceGraphSummary(plan: EvidenceGraphPlan): string {
	const lines = [
		'## Agentic Review Evidence Graph',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate graph',
		'',
		`- Reviews: ${plan.metrics.reviews} | Remediations: ${plan.metrics.remediations} | Verifications: ${plan.metrics.verifications} | Rollouts: ${plan.metrics.rollouts} | Knowledge: ${plan.metrics.knowledge}`,
		`- Nodes: ${plan.metrics.nodes} | Edges: ${plan.metrics.edges} | Active: ${plan.metrics.active} | Approval: ${plan.metrics.approvalRequired} | Manual review: ${plan.metrics.manualReview}`,
		`- Failed: ${plan.metrics.failed} | Cancelled: ${plan.metrics.cancelled} | Omitted: ${plan.metrics.omittedNodes} nodes / ${plan.metrics.omittedEdges} edges`,
	];
	if (plan.nodes.length > 0) {
		lines.push('', '### Evidence nodes', '');
		for (const node of plan.nodes) {
			lines.push(`- **${escapeText(node.id)}** (\`${node.kind}\`, \`${node.status}\`): ${formatNodeMetrics(node)}${node.dependencies.length > 0 ? ` | Depends on: ${node.dependencies.map(escapeText).join(', ')}` : ''}`);
			if (node.reason) {
				lines.push(`  Reason: ${escapeText(node.reason)}`);
			}
		}
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Retry: no',
		'- Apply: no',
		'- Rollout: no',
		'- Knowledge changes: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only evidence graph: no graph node or edge was executed. Approval, rollout, and knowledge changes remain in separate explicit flows.',
	);
	return lines.join('\n');
}

function addNode(nodes: Map<string, MutableNode>, node: MutableNode): void {
	if (!nodes.has(node.id)) {
		nodes.set(node.id, node);
	}
}

function addEdge(
	edges: Map<string, EvidenceGraphEdge>,
	source: string,
	target: string,
	kind: EvidenceGraphEdge['kind'],
): void {
	const key = `${kind}:${source}:${target}`;
	if (!edges.has(key)) {
		edges.set(key, { id: `edge-${hashText(key)}`, source, target, kind });
	}
}

function nodeId(kind: EvidenceNodeKind, id: string): string {
	const candidate = `${kind}-${id}`;
	return candidate.length <= 80 ? candidate : `${kind}-${hashText(id)}`;
}

function getReviewStatus(history: readonly AgentJob[]): EvidenceNodeStatus {
	const latest = history[history.length - 1];
	if (!latest) {
		return 'pending';
	}
	if (latest.status === 'approval_required') {
		return 'approval_required';
	}
	if (latest.status === 'cancelled') {
		return 'cancelled';
	}
	if (latest.status === 'applied' && isVerifiedApplied(latest)) {
		return 'passed';
	}
	if (history.some(job => isActiveStatus(job.status))) {
		return 'running';
	}
	return history.some(job => getJobStatus(job) === 'failed') ? 'failed' : 'pending';
}

function getJobStatus(job: AgentJob): EvidenceNodeStatus {
	if (job.status === 'queued' || job.status === 'running') {
		return 'running';
	}
	if (job.status === 'approval_required') {
		return 'approval_required';
	}
	if (job.status === 'cancelled') {
		return 'cancelled';
	}
	if (job.status === 'applied' && isVerifiedApplied(job)) {
		return 'passed';
	}
	if (isCiRemediationUnsuccessfulStatus(job.status)
		|| (job.verification?.ran === true && !job.verification.passed)
		|| (job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)) {
		return 'failed';
	}
	return 'pending';
}

function getVerificationStatus(job: AgentJob): EvidenceNodeStatus {
	const verificationFailed = (job.verification?.ran === true && !job.verification.passed)
		|| (job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)
		|| (job.testFirst !== undefined && ((job.testFirst.preFix.ran === true && job.testFirst.preFix.passed !== false)
			|| (job.testFirst.postFix?.ran === true && job.testFirst.postFix.passed !== true)));
	if (verificationFailed) {
		return 'failed';
	}
	if (hasPassedVerificationEvidence(job)) {
		return 'passed';
	}
	if (job.testFirst && !hasCompleteTestFirstEvidence(job)) {
		return 'pending';
	}
	if (job.verification || job.postApplyVerification || job.testFirst) {
		return 'pending';
	}
	return 'not_run';
}

function getRolloutStatus(rollout: EvidenceRolloutSignal): EvidenceNodeStatus {
	if (rollout.status === 'failed') {
		return 'failed';
	}
	if (rollout.status === 'cancelled') {
		return 'cancelled';
	}
	if (rollout.status === 'running') {
		return 'insufficient_evidence';
	}
	return rollout.decision;
}

function aggregateJobMetrics(jobs: readonly AgentJob[]): NonNullable<EvidenceGraphNode['metrics']> {
	return {
		attempts: jobs.length,
		verificationPassed: jobs.filter(job => job.verification?.ran === true && job.verification.passed).length,
		verificationFailed: jobs.filter(job => job.verification?.ran === true && !job.verification.passed).length,
		testFirstComplete: jobs.filter(hasCompleteTestFirstEvidence).length,
		testFirstIncomplete: jobs.filter(job => job.testFirst !== undefined && !hasCompleteTestFirstEvidence(job)).length,
		postApplyPassed: jobs.filter(job => job.postApplyVerification?.ran === true && job.postApplyVerification.passed).length,
		postApplyFailed: jobs.filter(job => job.postApplyVerification?.ran === true && !job.postApplyVerification.passed).length,
	};
}

function buildMetrics(
	nodes: readonly EvidenceGraphNode[],
	edges: readonly EvidenceGraphEdge[],
	omittedNodes: number,
	omittedEdges: number,
): EvidenceGraphMetrics {
	return {
		reviews: nodes.filter(node => node.kind === 'review').length,
		remediations: nodes.filter(node => node.kind === 'remediation').length,
		verifications: nodes.filter(node => node.kind === 'verification').length,
		rollouts: nodes.filter(node => node.kind === 'rollout').length,
		knowledge: nodes.filter(node => node.kind === 'knowledge').length,
		nodes: nodes.length,
		edges: edges.length,
		active: nodes.filter(node => node.status === 'running' || node.status === 'pending' || node.status === 'approval_required').length,
		approvalRequired: nodes.filter(node => node.approvalRequired).length,
		manualReview: nodes.filter(node => node.status === 'manual_review' || node.validation === 'manual_review').length,
		failed: nodes.filter(node => node.status === 'failed').length,
		cancelled: nodes.filter(node => node.status === 'cancelled').length,
		omittedNodes,
		omittedEdges,
	};
}

function normalizeJobs(jobs: readonly AgentJob[] | undefined): AgentJob[] {
	if (!Array.isArray(jobs)) {
		return [];
	}
	return jobs
		.filter(job => job && typeof job.id === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(job.id)
			&& job.finding && typeof job.finding.id === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(job.finding.id)
			&& JOB_STATUSES.has(job.status))
		.sort(compareJobs)
		.slice(-EVIDENCE_GRAPH_MAX_JOBS);
}

function normalizeRollouts(rollouts: readonly EvidenceRolloutSignal[] | undefined): EvidenceRolloutSignal[] {
	if (!Array.isArray(rollouts)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: EvidenceRolloutSignal[] = [];
	for (const rollout of rollouts.slice(0, EVIDENCE_GRAPH_MAX_ROLLOUTS)) {
		if (!rollout || typeof rollout !== 'object') {
			continue;
		}
		const runId = normalizeId(rollout.runId);
		if (!runId || ids.has(runId) || !ROLLOUT_STATUSES.has(rollout.status) || !ROLLOUT_DECISIONS.has(rollout.decision)) {
			continue;
		}
		ids.add(runId);
		const jobId = normalizeId(rollout.jobId);
		const findingId = normalizeId(rollout.findingId);
		const candidateId = normalizeId(rollout.candidateId);
		normalized.push({
			runId,
			...(jobId ? { jobId } : {}),
			...(findingId ? { findingId } : {}),
			...(candidateId ? { candidateId } : {}),
			status: rollout.status,
			decision: rollout.decision,
			...normalizeOptionalCount(rollout.sampleSize, 'sampleSize'),
			...normalizeOptionalCount(rollout.totalExpected, 'totalExpected'),
		});
	}
	return normalized;
}

function normalizeKnowledge(knowledge: readonly EvidenceKnowledgeSignal[] | undefined): EvidenceKnowledgeSignal[] {
	if (!Array.isArray(knowledge)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: EvidenceKnowledgeSignal[] = [];
	for (const item of knowledge.slice(0, EVIDENCE_GRAPH_MAX_KNOWLEDGE)) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const id = normalizeId(item.id);
		if (!id || ids.has(id) || !KNOWLEDGE_KINDS.has(item.kind) || !KNOWLEDGE_STATUSES.has(item.status ?? 'none')
			|| (item.validation !== 'benchmark' && item.validation !== 'manual_review')) {
			continue;
		}
		ids.add(id);
		const patternId = normalizeId(item.patternId);
		const status = item.status === undefined ? undefined : item.status;
		normalized.push({
			id,
			...(patternId ? { patternId } : {}),
			...(normalizeReferences(item.findingIds).length > 0 ? { findingIds: normalizeReferences(item.findingIds) } : {}),
			...(normalizeReferences(item.jobIds).length > 0 ? { jobIds: normalizeReferences(item.jobIds) } : {}),
			kind: item.kind,
			validation: item.validation,
			...(status ? { status } : {}),
		});
	}
	return normalized;
}

function normalizeReferences(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const ids = value
		.map((entry: unknown) => normalizeId(entry))
		.filter((entry: unknown): entry is string => entry !== undefined);
	return [...new Set(ids)].slice(0, EVIDENCE_GRAPH_MAX_REFERENCES);
}

function normalizeOptionalCount(value: unknown, field: 'sampleSize' | 'totalExpected'): Record<string, number> {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? { [field]: Math.floor(value) } : {};
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function isActiveStatus(status: AgentJobStatus): boolean {
	return status === 'queued' || status === 'running' || status === 'approval_required';
}

function hasPassedVerificationEvidence(job: AgentJob): boolean {
	return job.verification?.ran === true
		&& job.verification.passed === true
		&& !(job.postApplyVerification?.ran === true && !job.postApplyVerification.passed)
		&& (!job.testFirst || hasCompleteTestFirstEvidence(job));
}

function isVerifiedApplied(job: AgentJob): boolean {
	return job.status === 'applied' && hasPassedVerificationEvidence(job);
}

function hasCompleteTestFirstEvidence(job: AgentJob): boolean {
	return job.testFirst?.preFix.ran === true
		&& job.testFirst.preFix.passed === false
		&& job.testFirst.postFix?.ran === true
		&& job.testFirst.postFix.passed === true;
}

function compareJobs(left: AgentJob, right: AgentJob): number {
	return left.createdAt.localeCompare(right.createdAt) || left.updatedAt.localeCompare(right.updatedAt);
}

function hashText(value: string): string {
	let hash = 2166136261;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, '0');
}

function formatNodeMetrics(node: EvidenceGraphNode): string {
	const metrics = node.metrics ?? {};
	const parts: string[] = [];
	if (metrics.attempts !== undefined) { parts.push(`attempts=${metrics.attempts}`); }
	if (metrics.verificationPassed !== undefined) { parts.push(`verify=${metrics.verificationPassed} passed/${metrics.verificationFailed ?? 0} failed`); }
	if (metrics.testFirstComplete !== undefined) { parts.push(`test-first=${metrics.testFirstComplete} complete/${metrics.testFirstIncomplete ?? 0} incomplete`); }
	if (metrics.postApplyPassed !== undefined) { parts.push(`post-apply=${metrics.postApplyPassed} passed/${metrics.postApplyFailed ?? 0} failed`); }
	if (metrics.sampleSize !== undefined) { parts.push(`sample=${metrics.sampleSize}`); }
	if (metrics.totalExpected !== undefined) { parts.push(`expected=${metrics.totalExpected}`); }
	return parts.length > 0 ? parts.join(' | ') : 'aggregate status only';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
