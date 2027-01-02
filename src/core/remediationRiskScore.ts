import type { CiRemediationFailureStage } from './ciRemediationFeedback';
import type { RemediationPlaybookStepType, RemediationPlaybookValidation } from './remediationPlaybook';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const REMEDIATION_RISK_MAX_PATTERNS = 30;
export const REMEDIATION_RISK_MAX_ITEMS = 20;
export const REMEDIATION_RISK_MAX_REFERENCES = 20;
export const REMEDIATION_RISK_MAX_REASON_CATEGORIES = 8;

export type RemediationRiskKind = 'finding' | 'playbook';
export type RemediationRiskBand = 'low' | 'medium' | 'high' | 'critical';
export type RemediationRiskReasonCategory =
	| 'failure_stage' | 'retry_budget_exhausted' | 'unrecovered_outcomes' | 'test_first_incomplete'
	| 'post_apply_failed' | 'pre_apply_failed' | 'dependencies_unresolved' | 'manual_review'
	| 'approval_required' | 'recovered_evidence' | 'insufficient_evidence';

export interface RemediationRiskPattern {
	id: string;
	kind: RemediationRiskKind;
	playbookId?: string;
	stepType?: RemediationPlaybookStepType;
	failureStage?: CiRemediationFailureStage;
	attempts?: number;
	outcomes?: number;
	recovered?: number;
	recurring?: number;
	testFirstComplete?: number;
	testFirstIncomplete?: number;
	preApplyPassed?: number;
	preApplyFailed?: number;
	postApplyPassed?: number;
	postApplyFailed?: number;
	dependencies?: readonly string[];
	validation?: RemediationPlaybookValidation;
	approvalRequired?: boolean;
	manualReview?: boolean;
	verifiedApplied?: boolean;
}

export interface RemediationRiskInput {
	patterns?: readonly RemediationRiskPattern[];
}

export interface RemediationRiskItem {
	id: string;
	kind: RemediationRiskKind;
	playbookId?: string;
	stepType?: RemediationPlaybookStepType;
	score: number;
	band: RemediationRiskBand;
	failureStage?: CiRemediationFailureStage;
	attempts: number;
	outcomes: number;
	recovered: number;
	dependencies: string[];
	validation: RemediationPlaybookValidation;
	approvalRequired: boolean;
	manualReview: boolean;
	reasonCategories: RemediationRiskReasonCategory[];
	omittedReasonCategories: number;
}

export interface RemediationRiskMetrics {
	totalPatterns: number;
	totalItems: number;
	omittedItems: number;
	critical: number;
	high: number;
	medium: number;
	low: number;
	approvalRequired: number;
	manualReview: number;
	averageScore: number;
	maxScore: number;
}

export interface RemediationRiskPlan {
	status: 'complete' | 'partial' | 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	items: RemediationRiskItem[];
	metrics: RemediationRiskMetrics;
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

const FAILURE_STAGES: readonly CiRemediationFailureStage[] = [
	'generate', 'pre_apply_verification', 'approval', 'apply', 'post_apply_verification', 'runtime',
];
const VALIDATIONS = new Set<RemediationPlaybookValidation>(['none', 'explicit_approval', 'benchmark', 'manual_review']);
const STEP_TYPES = new Set<RemediationPlaybookStepType>(['test_first', 'verify', 'retry', 'apply', 'rollout']);

export function buildRemediationRiskScore(input: RemediationRiskInput = {}): RemediationRiskPlan {
	const patterns = normalizePatterns(input.patterns);
	const allItems = patterns.map(toRiskItem).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
	const items = allItems.slice(0, REMEDIATION_RISK_MAX_ITEMS);
	const omittedItems = Math.max(0, allItems.length - REMEDIATION_RISK_MAX_ITEMS);
	const hasManualReview = items.some(item => item.manualReview || item.validation === 'manual_review');
	const hasApproval = items.some(item => item.approvalRequired || item.validation === 'explicit_approval' || item.validation === 'benchmark');
	const status = hasManualReview ? 'manual_review' : hasApproval ? 'approval_required' : items.length > 0 && omittedItems === 0 ? 'complete' : patterns.length > 0 || omittedItems > 0 ? 'partial' : 'none';
	const requiresApproval = status === 'manual_review' || status === 'approval_required';
	const totalScore = items.reduce((sum, item) => sum + item.score, 0);
	return {
		status,
		requiresApproval,
		dryRun: true,
		items,
		metrics: {
			totalPatterns: patterns.length,
			totalItems: items.length,
			omittedItems,
			critical: items.filter(item => item.band === 'critical').length,
			high: items.filter(item => item.band === 'high').length,
			medium: items.filter(item => item.band === 'medium').length,
			low: items.filter(item => item.band === 'low').length,
			approvalRequired: items.filter(item => item.approvalRequired).length,
			manualReview: items.filter(item => item.manualReview).length,
			averageScore: items.length === 0 ? 0 : Math.round((totalScore / items.length) * 100) / 100,
			maxScore: items.length === 0 ? 0 : Math.max(...items.map(item => item.score)),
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

export function formatRemediationRiskSummary(plan: RemediationRiskPlan): string {
	const lines = [
		'## Agentic Remediation Risk Score',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate risk',
		'',
		`- Items: ${plan.metrics.totalItems} | Critical: ${plan.metrics.critical} | High: ${plan.metrics.high} | Medium: ${plan.metrics.medium} | Low: ${plan.metrics.low}`,
		`- Approval: ${plan.metrics.approvalRequired} | Manual review: ${plan.metrics.manualReview} | Average: ${plan.metrics.averageScore} | Max: ${plan.metrics.maxScore} | Omitted: ${plan.metrics.omittedItems}`,
	];
	if (plan.items.length > 0) {
		lines.push('', '### Ranked remediation risk', '');
		for (const item of plan.items) {
			lines.push(`- **${escapeText(item.id)}** (\`${item.kind}\`): **${item.score}/100 ${item.band}** | Validation: \`${item.validation}\` | Reasons: ${item.reasonCategories.join(', ') || 'none'}`);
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
		'Read-only risk scoring: no remediation action, verification, rollout, push, or deploy was executed.',
	);
	return lines.join('\n');
}

function toRiskItem(pattern: RemediationRiskPattern): RemediationRiskItem {
	const attempts = pattern.attempts ?? 0;
	const outcomes = pattern.outcomes ?? Math.max(1, attempts);
	const recovered = pattern.recovered ?? 0;
	const unresolved = Math.max(0, outcomes - recovered);
	const dependencies = normalizeReferences(pattern.dependencies);
	const validation = pattern.validation ?? 'explicit_approval';
	const manualReview = pattern.manualReview === true || validation === 'manual_review';
	const approvalRequired = pattern.approvalRequired ?? validation !== 'none';
	const hasVerificationEvidence = [pattern.preApplyPassed, pattern.preApplyFailed, pattern.postApplyPassed, pattern.postApplyFailed]
		.some(count => (count ?? 0) > 0);
	let score = failureStageWeight(pattern.failureStage);
	score += Math.min(attempts, 2) * 5;
	if (attempts >= 2) {
		score += 10;
	}
	score += outcomes > 0 ? Math.round((unresolved / outcomes) * 20) : 10;
	score += Math.min(pattern.testFirstIncomplete ?? 0, 2) * 5;
	if ((pattern.postApplyFailed ?? 0) > 0) {
		score += 15;
	} else if ((pattern.postApplyPassed ?? 0) === 0 && pattern.failureStage === 'post_apply_verification') {
		score += 10;
	}
	if ((pattern.preApplyFailed ?? 0) > 0) {
		score += 10;
	}
	score += Math.min(dependencies.length, 3) * 5;
	if (manualReview) {
		score += 15;
	} else if (approvalRequired) {
		score += 5;
	}
	if (pattern.verifiedApplied) {
		score -= 15;
	}
	if (recovered > 0 && unresolved === 0) {
		score -= 10;
	}
	if (!pattern.verifiedApplied && !hasVerificationEvidence) {
		score += 10;
	}
	score = Math.max(0, Math.min(100, Math.round(score)));
	const reasons: RemediationRiskReasonCategory[] = [];
	if (pattern.failureStage) {
		reasons.push('failure_stage');
	}
	if (attempts >= 2) {
		reasons.push('retry_budget_exhausted');
	}
	if (unresolved > 0) {
		reasons.push('unrecovered_outcomes');
	}
	if ((pattern.testFirstIncomplete ?? 0) > 0) {
		reasons.push('test_first_incomplete');
	}
	if ((pattern.postApplyFailed ?? 0) > 0) {
		reasons.push('post_apply_failed');
	}
	if ((pattern.preApplyFailed ?? 0) > 0) {
		reasons.push('pre_apply_failed');
	}
	if (dependencies.length > 0) {
		reasons.push('dependencies_unresolved');
	}
	if (manualReview) {
		reasons.push('manual_review');
	} else if (approvalRequired) {
		reasons.push('approval_required');
	}
	if (pattern.verifiedApplied || recovered > 0) {
		reasons.push('recovered_evidence');
	}
	if (!hasVerificationEvidence) {
		reasons.push('insufficient_evidence');
	}
	return {
		id: pattern.id,
		kind: pattern.kind,
		...(pattern.playbookId ? { playbookId: pattern.playbookId } : {}),
		...(pattern.stepType && STEP_TYPES.has(pattern.stepType) ? { stepType: pattern.stepType } : {}),
		score,
		band: riskBand(score),
		...(pattern.failureStage ? { failureStage: pattern.failureStage } : {}),
		attempts,
		outcomes,
		recovered,
		dependencies,
		validation,
		approvalRequired,
		manualReview,
		reasonCategories: reasons.slice(0, REMEDIATION_RISK_MAX_REASON_CATEGORIES),
		omittedReasonCategories: Math.max(0, reasons.length - REMEDIATION_RISK_MAX_REASON_CATEGORIES),
	};
}

function normalizePatterns(patterns: readonly RemediationRiskPattern[] | undefined): RemediationRiskPattern[] {
	if (!Array.isArray(patterns)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: RemediationRiskPattern[] = [];
	for (const pattern of patterns) {
		if (!pattern || typeof pattern !== 'object') {
			continue;
		}
		const id = normalizeId(pattern.id);
		const kind = pattern.kind === 'finding' || pattern.kind === 'playbook' ? pattern.kind : undefined;
		if (!id || !kind || ids.has(`${kind}:${id}`)) {
			continue;
		}
		const attempts = normalizeCount(pattern.attempts) ?? 0;
		const outcomes = normalizeCount(pattern.outcomes) ?? Math.max(1, attempts);
		const recovered = normalizeCount(pattern.recovered) ?? 0;
		const recurring = normalizeCount(pattern.recurring) ?? Math.max(0, outcomes - recovered);
		if (recovered > outcomes || recurring > outcomes) {
			continue;
		}
		const validation = pattern.validation !== undefined && VALIDATIONS.has(pattern.validation) ? pattern.validation : 'explicit_approval';
		const failureStage = pattern.failureStage && FAILURE_STAGES.includes(pattern.failureStage) ? pattern.failureStage : undefined;
		ids.add(`${kind}:${id}`);
		normalized.push({
			id,
			kind,
			...(normalizeId(pattern.playbookId) ? { playbookId: pattern.playbookId } : {}),
			...(pattern.stepType && STEP_TYPES.has(pattern.stepType) ? { stepType: pattern.stepType } : {}),
			...(failureStage ? { failureStage } : {}),
			attempts,
			outcomes,
			recovered,
			recurring,
			...normalizeOptionalCount(pattern.testFirstComplete, 'testFirstComplete'),
			...normalizeOptionalCount(pattern.testFirstIncomplete, 'testFirstIncomplete'),
			...normalizeOptionalCount(pattern.preApplyPassed, 'preApplyPassed'),
			...normalizeOptionalCount(pattern.preApplyFailed, 'preApplyFailed'),
			...normalizeOptionalCount(pattern.postApplyPassed, 'postApplyPassed'),
			...normalizeOptionalCount(pattern.postApplyFailed, 'postApplyFailed'),
			dependencies: normalizeReferences(pattern.dependencies),
			validation,
			approvalRequired: pattern.approvalRequired ?? validation !== 'none',
			manualReview: pattern.manualReview === true || validation === 'manual_review',
			...(pattern.verifiedApplied === true ? { verifiedApplied: true } : {}),
		});
	}
	return normalized.slice(0, REMEDIATION_RISK_MAX_PATTERNS);
}

function normalizeOptionalCount(value: unknown, field: string): Record<string, number> {
	const count = normalizeCount(value);
	return count === undefined ? {} : { [field]: count };
}

function normalizeCount(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function normalizeReferences(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const ids = value
		.map((entry: unknown) => normalizeId(entry))
		.filter((entry: unknown): entry is string => entry !== undefined);
	return [...new Set(ids)].slice(0, REMEDIATION_RISK_MAX_REFERENCES);
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function failureStageWeight(stage: CiRemediationFailureStage | undefined): number {
	if (stage === 'apply') {
		return 30;
	}
	if (stage === 'pre_apply_verification' || stage === 'post_apply_verification') {
		return 25;
	}
	if (stage === 'generate' || stage === 'runtime') {
		return 20;
	}
	if (stage === 'approval') {
		return 15;
	}
	return 10;
}

function riskBand(score: number): RemediationRiskBand {
	return score >= 80 ? 'critical' : score >= 55 ? 'high' : score >= 30 ? 'medium' : 'low';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
