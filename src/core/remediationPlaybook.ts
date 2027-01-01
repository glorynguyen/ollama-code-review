import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const REMEDIATION_PLAYBOOK_MAX_JOBS = 20;
export const REMEDIATION_PLAYBOOK_MAX_PATTERNS = 10;
export const REMEDIATION_PLAYBOOK_MAX_STEPS = 5;
export const REMEDIATION_PLAYBOOK_MAX_REFERENCES = 20;

export type RemediationPlaybookStrategy = 'retry' | 'test_first' | 'verify' | 'manual_review' | 'monitor';
export type RemediationPlaybookStepType = 'test_first' | 'verify' | 'retry' | 'apply' | 'rollout';
export type RemediationPlaybookValidation = 'none' | 'explicit_approval' | 'benchmark' | 'manual_review';
export type RemediationPlaybookReasonCategory = 'test_first_with_approval' | 'retry_with_approval' | 'apply_with_approval' | 'benchmark_validation' | 'verification' | 'manual_review' | 'rollout_evaluation';

export interface RemediationPlaybookPattern {
	id: string;
	strategy: RemediationPlaybookStrategy;
	validation?: RemediationPlaybookValidation;
	findingIds?: readonly string[];
	jobIds?: readonly string[];
	targetJobId?: string;
	verifiedApplied?: boolean;
}

export interface RemediationPlaybookInput {
	patterns?: readonly RemediationPlaybookPattern[];
	evaluateRollout?: boolean;
}

export interface RemediationPlaybookStep {
	id: string;
	patternId: string;
	type: RemediationPlaybookStepType;
	status: 'approval_required' | 'manual_review';
	validation: RemediationPlaybookValidation;
	approvalRequired: true;
	dependsOn: string[];
	findingIds: string[];
	jobIds: string[];
	targetJobId?: string;
	reasonCategory: RemediationPlaybookReasonCategory;
}

export interface RemediationPlaybookMetrics {
	totalPatterns: number;
	totalSteps: number;
	omittedPatterns: number;
	omittedSteps: number;
	approvalRequired: number;
	manualReview: number;
	testFirst: number;
	verify: number;
	retry: number;
	apply: number;
	rollout: number;
}

export interface RemediationPlaybookPlan {
	status: 'approval_required' | 'manual_review' | 'partial' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	evaluateRollout: boolean;
	steps: RemediationPlaybookStep[];
	metrics: RemediationPlaybookMetrics;
	approval: {
		required: boolean;
		providerCalls: false;
		jobCreation: false;
		testFirst: false;
		retry: false;
		verificationExecution: false;
		apply: false;
		rollout: false;
		configurationChange: false;
		pushOrDeploy: false;
	};
}

const STRATEGIES = new Set<RemediationPlaybookStrategy>(['retry', 'test_first', 'verify', 'manual_review', 'monitor']);
const VALIDATIONS = new Set<RemediationPlaybookValidation>(['none', 'explicit_approval', 'benchmark', 'manual_review']);

export function buildRemediationPlaybook(input: RemediationPlaybookInput = {}): RemediationPlaybookPlan {
	const rawPatterns = Array.isArray(input.patterns) ? input.patterns : [];
	const patterns = normalizePatterns(rawPatterns).slice(0, REMEDIATION_PLAYBOOK_MAX_PATTERNS);
	const omittedPatterns = Math.max(0, rawPatterns.length - REMEDIATION_PLAYBOOK_MAX_PATTERNS);
	const evaluateRollout = input.evaluateRollout === true;
	const allSteps: RemediationPlaybookStep[] = [];
	for (const pattern of patterns) {
		allSteps.push(...stepsForPattern(pattern, evaluateRollout));
	}
	const steps = allSteps.slice(0, REMEDIATION_PLAYBOOK_MAX_STEPS);
	const omittedSteps = Math.max(0, allSteps.length - REMEDIATION_PLAYBOOK_MAX_STEPS);
	const hasManualReview = steps.some(step => step.validation === 'manual_review');
	const status = hasManualReview ? 'manual_review' : steps.length > 0 ? 'approval_required' : patterns.length > 0 || omittedSteps > 0 ? 'partial' : 'none';
	const requiresApproval = status === 'manual_review' || status === 'approval_required';
	return {
		status,
		requiresApproval,
		dryRun: true,
		evaluateRollout,
		steps,
		metrics: {
			totalPatterns: patterns.length,
			totalSteps: steps.length,
			omittedPatterns,
			omittedSteps,
			approvalRequired: steps.filter(step => step.approvalRequired).length,
			manualReview: steps.filter(step => step.validation === 'manual_review').length,
			testFirst: steps.filter(step => step.type === 'test_first').length,
			verify: steps.filter(step => step.type === 'verify').length,
			retry: steps.filter(step => step.type === 'retry').length,
			apply: steps.filter(step => step.type === 'apply').length,
			rollout: steps.filter(step => step.type === 'rollout').length,
		},
		approval: {
			required: requiresApproval,
			providerCalls: false,
			jobCreation: false,
			testFirst: false,
			retry: false,
			verificationExecution: false,
			apply: false,
			rollout: false,
			configurationChange: false,
			pushOrDeploy: false,
		},
	};
}

export function formatRemediationPlaybookSummary(plan: RemediationPlaybookPlan): string {
	const lines = [
		'## Agentic Remediation Playbook',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		`**Rollout evaluation:** ${plan.evaluateRollout ? 'requested' : 'not requested'}`,
		'',
		'### Aggregate playbook',
		'',
		`- Patterns: ${plan.metrics.totalPatterns} | Steps: ${plan.metrics.totalSteps} | Approval: ${plan.metrics.approvalRequired} | Manual review: ${plan.metrics.manualReview}`,
		`- Test-first: ${plan.metrics.testFirst} | Verify: ${plan.metrics.verify} | Retry: ${plan.metrics.retry} | Apply: ${plan.metrics.apply} | Rollout: ${plan.metrics.rollout}`,
		`- Omitted: ${plan.metrics.omittedPatterns} patterns / ${plan.metrics.omittedSteps} steps`,
	];
	if (plan.steps.length > 0) {
		lines.push('', '### Proposed steps', '');
		for (const step of plan.steps) {
			lines.push(`- **${escapeText(step.id)}** (\`${step.type}\`, pattern \`${escapeText(step.patternId)}\`): \`${step.status}\` | Validation: \`${step.validation}\` | Depends on: ${step.dependsOn.length > 0 ? step.dependsOn.map(escapeText).join(', ') : 'none'}`);
		}
	}
	lines.push(
		'',
		'### Approval boundary',
		'',
		'- Provider calls: no',
		'- Job creation: no',
		'- Test-first creation: no',
		'- Retry: no',
		'- Verification execution: no',
		'- Apply: no',
		'- Rollout: no',
		'- Configuration changes: no',
		'- Push or deploy: no',
		'',
		'Read-only remediation playbook: no step was executed. Every proposed action remains in a separate explicit approval or manual-review flow.',
	);
	return lines.join('\n');
}

function stepsForPattern(pattern: RemediationPlaybookPattern, evaluateRollout: boolean): RemediationPlaybookStep[] {
	if (pattern.strategy === 'manual_review' || pattern.validation === 'manual_review') {
		return [makeStep(pattern, 'verify', 0, [], 'manual_review', 'manual_review')];
	}
	if (pattern.strategy === 'monitor') {
		if (!evaluateRollout || !pattern.verifiedApplied) {
			return [];
		}
		const verify = makeStep(pattern, 'verify', 0, [], 'benchmark', 'verification');
		return [verify, makeStep(pattern, 'rollout', 1, [verify.id], 'benchmark', 'rollout_evaluation')];
	}
	if (pattern.strategy === 'verify') {
		return [makeStep(pattern, 'verify', 0, [], pattern.validation ?? 'benchmark', pattern.validation === 'benchmark' ? 'benchmark_validation' : 'verification')];
	}
	if (pattern.strategy === 'retry') {
		const verify = makeStep(pattern, 'verify', 0, [], pattern.validation ?? 'explicit_approval', 'verification');
		return [verify, makeStep(pattern, 'retry', 1, [verify.id], 'explicit_approval', 'retry_with_approval')];
	}
	const validation = pattern.validation ?? 'explicit_approval';
	const testFirst = makeStep(pattern, 'test_first', 0, [], validation, 'test_first_with_approval');
	const verify = makeStep(pattern, 'verify', 1, [testFirst.id], validation, 'verification');
	const apply = makeStep(pattern, 'apply', 2, [verify.id], validation, 'apply_with_approval');
	const steps = [testFirst, verify, apply];
	if (evaluateRollout && pattern.verifiedApplied) {
		steps.push(makeStep(pattern, 'rollout', 3, [apply.id], 'benchmark', 'rollout_evaluation'));
	}
	return steps;
}

function makeStep(
	pattern: RemediationPlaybookPattern,
	type: RemediationPlaybookStepType,
	index: number,
	dependsOn: readonly string[],
	validation: RemediationPlaybookValidation,
	reasonCategory: RemediationPlaybookReasonCategory,
): RemediationPlaybookStep {
	const id = stepId(pattern.id, index, type);
	return {
		id,
		patternId: pattern.id,
		type,
		status: validation === 'manual_review' ? 'manual_review' : 'approval_required',
		validation,
		approvalRequired: true,
		dependsOn: [...dependsOn],
		findingIds: normalizeReferences(pattern.findingIds),
		jobIds: normalizeReferences(pattern.jobIds),
		...(normalizeId(pattern.targetJobId) ? { targetJobId: pattern.targetJobId } : {}),
		reasonCategory,
	};
}

function normalizePatterns(patterns: readonly RemediationPlaybookPattern[]): RemediationPlaybookPattern[] {
	const ids = new Set<string>();
	const normalized: RemediationPlaybookPattern[] = [];
	for (const pattern of patterns) {
		if (!pattern || typeof pattern !== 'object') {
			continue;
		}
		const id = normalizeId(pattern.id);
		if (!id || ids.has(id) || !STRATEGIES.has(pattern.strategy)) {
			continue;
		}
		const validation = pattern.validation === undefined ? undefined : VALIDATIONS.has(pattern.validation) ? pattern.validation : undefined;
		ids.add(id);
		normalized.push({
			id,
			strategy: pattern.strategy,
			...(validation ? { validation } : {}),
			...(normalizeReferences(pattern.findingIds).length > 0 ? { findingIds: normalizeReferences(pattern.findingIds) } : {}),
			...(normalizeReferences(pattern.jobIds).length > 0 ? { jobIds: normalizeReferences(pattern.jobIds) } : {}),
			...(normalizeId(pattern.targetJobId) ? { targetJobId: pattern.targetJobId } : {}),
			...(pattern.verifiedApplied === true ? { verifiedApplied: true } : {}),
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
	return [...new Set(ids)].slice(0, REMEDIATION_PLAYBOOK_MAX_REFERENCES);
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function stepId(patternId: string, index: number, type: RemediationPlaybookStepType): string {
	const candidate = `playbook-${patternId}-${index}-${type}`;
	return candidate.length <= 80 ? candidate : `playbook-${hashText(`${patternId}:${index}:${type}`)}`;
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
