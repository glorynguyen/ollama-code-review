import type { RemediationPlaybookStepType, RemediationPlaybookValidation } from './remediationPlaybook';
import type { RemediationRiskBand } from './remediationRiskScore';
import { REVIEW_CHANGE_SIMULATOR_ID_PATTERN } from './reviewChangeSimulator';

export const REMEDIATION_PORTFOLIO_MAX_CANDIDATES = 30;
export const REMEDIATION_PORTFOLIO_MAX_SELECTIONS = 5;
export const REMEDIATION_PORTFOLIO_MAX_MANUAL = 5;
export const REMEDIATION_PORTFOLIO_MAX_BLOCKED = 5;
export const REMEDIATION_PORTFOLIO_MAX_REFERENCES = 20;

export type RemediationPortfolioBudgetUnit = 'attempt' | 'run' | 'job';
export type RemediationPortfolioReasonCategory = 'risk_priority' | 'manual_review' | 'dependency_blocked' | 'budget_exhausted';

export interface RemediationPortfolioCandidate {
	id: string;
	playbookId?: string;
	type: RemediationPlaybookStepType;
	riskScore: number;
	riskBand: RemediationRiskBand;
	attempts?: number;
	dependencies?: readonly string[];
	validation?: RemediationPlaybookValidation;
	approvalRequired?: boolean;
	manualReview?: boolean;
}

export interface RemediationPortfolioInput {
	candidates?: readonly RemediationPortfolioCandidate[];
}

export interface RemediationPortfolioBudget {
	used: number;
	limit: number;
	remaining: number;
	unit: RemediationPortfolioBudgetUnit;
}

export interface RemediationPortfolioSelection {
	id: string;
	playbookId?: string;
	type: RemediationPlaybookStepType;
	status: 'selected' | 'manual_review' | 'blocked';
	riskScore: number;
	riskBand: RemediationRiskBand;
	dependencies: string[];
	validation: RemediationPlaybookValidation;
	approvalRequired: boolean;
	manualReview: boolean;
	budget: RemediationPortfolioBudget;
	reasonCategory: RemediationPortfolioReasonCategory;
}

export interface RemediationPortfolioBudgetTotal {
	used: number;
	limit: number;
	remaining: number;
}

export interface RemediationPortfolioMetrics {
	totalCandidates: number;
	selected: number;
	manualReview: number;
	blocked: number;
	omitted: number;
	approvalRequired: number;
	critical: number;
	high: number;
	medium: number;
	low: number;
	budget: {
		attempts: RemediationPortfolioBudgetTotal;
		runs: RemediationPortfolioBudgetTotal;
		jobs: RemediationPortfolioBudgetTotal;
	};
}

export interface RemediationPortfolioPlan {
	status: 'complete' | 'partial' | 'approval_required' | 'manual_review' | 'none';
	requiresApproval: boolean;
	dryRun: true;
	selections: RemediationPortfolioSelection[];
	manualReview: RemediationPortfolioSelection[];
	blocked: RemediationPortfolioSelection[];
	metrics: RemediationPortfolioMetrics;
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

interface NormalizedCandidate extends Omit<RemediationPortfolioCandidate, 'dependencies' | 'validation' | 'approvalRequired' | 'manualReview'> {
	dependencies: string[];
	validation: RemediationPlaybookValidation;
	approvalRequired: boolean;
	manualReview: boolean;
	budget: RemediationPortfolioBudget;
}

const STEP_TYPES = new Set<RemediationPlaybookStepType>(['test_first', 'verify', 'retry', 'apply', 'rollout']);
const BANDS = new Set<RemediationRiskBand>(['low', 'medium', 'high', 'critical']);
const VALIDATIONS = new Set<RemediationPlaybookValidation>(['none', 'explicit_approval', 'benchmark', 'manual_review']);

export function buildRemediationPortfolio(input: RemediationPortfolioInput = {}): RemediationPortfolioPlan {
	const candidates = normalizeCandidates(input.candidates);
	const pending = [...candidates].sort((left, right) => right.riskScore - left.riskScore || left.id.localeCompare(right.id));
	const selected: RemediationPortfolioSelection[] = [];
	const manual: RemediationPortfolioSelection[] = [];
	const blocked: RemediationPortfolioSelection[] = [];
	const selectedIds = new Set<string>();
	const handledIds = new Set<string>();
	while (pending.length > 0 && selected.length < REMEDIATION_PORTFOLIO_MAX_SELECTIONS) {
		let progress = false;
		for (let index = 0; index < pending.length; index += 1) {
			if (selected.length >= REMEDIATION_PORTFOLIO_MAX_SELECTIONS) {
				break;
			}
			const candidate = pending[index];
			if (candidate.manualReview) {
				if (manual.length < REMEDIATION_PORTFOLIO_MAX_MANUAL) {
					manual.push(toSelection(candidate, 'manual_review', 'manual_review'));
				}
				pending.splice(index, 1);
				handledIds.add(candidate.id);
				progress = true;
				index -= 1;
				continue;
			}
			if (candidate.budget.remaining <= 0) {
				if (blocked.length < REMEDIATION_PORTFOLIO_MAX_BLOCKED) {
					blocked.push(toSelection(candidate, 'blocked', 'budget_exhausted'));
				}
				pending.splice(index, 1);
				handledIds.add(candidate.id);
				progress = true;
				index -= 1;
				continue;
			}
			if (candidate.dependencies.every(dependency => selectedIds.has(dependency))) {
				selected.push(toSelection(candidate, 'selected', 'risk_priority'));
				selectedIds.add(candidate.id);
				handledIds.add(candidate.id);
				pending.splice(index, 1);
				progress = true;
				index -= 1;
				continue;
			}
			if (candidate.dependencies.length > 0 && candidate.dependencies.every(dependency => handledIds.has(dependency))) {
				if (blocked.length < REMEDIATION_PORTFOLIO_MAX_BLOCKED) {
					blocked.push(toSelection(candidate, 'blocked', 'dependency_blocked'));
				}
				pending.splice(index, 1);
				handledIds.add(candidate.id);
				progress = true;
				index -= 1;
			}
		}
		if (!progress) {
			for (const candidate of pending) {
				if (blocked.length < REMEDIATION_PORTFOLIO_MAX_BLOCKED) {
					blocked.push(toSelection(candidate, 'blocked', 'dependency_blocked'));
				}
				handledIds.add(candidate.id);
			}
			break;
		}
	}
	const omitted = Math.max(0, candidates.length - selected.length - manual.length - blocked.length);
	const visible = [...selected, ...manual, ...blocked];
	const hasManualReview = manual.length > 0;
	const hasApproval = selected.some(item => item.approvalRequired || item.validation === 'explicit_approval' || item.validation === 'benchmark');
	const status = hasManualReview ? 'manual_review' : hasApproval ? 'approval_required' : selected.length > 0 && omitted === 0 ? 'complete' : candidates.length > 0 || omitted > 0 || blocked.length > 0 ? 'partial' : 'none';
	const requiresApproval = status === 'manual_review' || status === 'approval_required';
	return {
		status,
		requiresApproval,
		dryRun: true,
		selections: selected,
		manualReview: manual,
		blocked,
		metrics: {
			totalCandidates: candidates.length,
			selected: selected.length,
			manualReview: manual.length,
			blocked: blocked.length,
			omitted,
			approvalRequired: selected.filter(item => item.approvalRequired).length,
			critical: visible.filter(item => item.riskBand === 'critical').length,
			high: visible.filter(item => item.riskBand === 'high').length,
			medium: visible.filter(item => item.riskBand === 'medium').length,
			low: visible.filter(item => item.riskBand === 'low').length,
			budget: summarizeBudget(selected),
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

export function formatRemediationPortfolioSummary(plan: RemediationPortfolioPlan): string {
	const lines = [
		'## Agentic Remediation Portfolio Planner',
		'',
		`**Status:** ${plan.status}`,
		`**Dry run:** yes`,
		`**Approval required:** ${plan.requiresApproval ? 'yes' : 'no'}`,
		'',
		'### Aggregate portfolio',
		'',
		`- Candidates: ${plan.metrics.totalCandidates} | Selected: ${plan.metrics.selected} | Manual: ${plan.metrics.manualReview} | Blocked: ${plan.metrics.blocked} | Omitted: ${plan.metrics.omitted}`,
		`- Critical: ${plan.metrics.critical} | High: ${plan.metrics.high} | Medium: ${plan.metrics.medium} | Low: ${plan.metrics.low}`,
		`- Budget attempts: ${plan.metrics.budget.attempts.used}/${plan.metrics.budget.attempts.limit} | runs: ${plan.metrics.budget.runs.used}/${plan.metrics.budget.runs.limit} | jobs: ${plan.metrics.budget.jobs.used}/${plan.metrics.budget.jobs.limit}`,
	];
	for (const [title, items] of [['Selected playbook steps', plan.selections], ['Manual review', plan.manualReview], ['Blocked', plan.blocked]] as const) {
		if (items.length > 0) {
			lines.push('', `### ${title}`, '');
			for (const item of items) {
				lines.push(`- **${escapeText(item.id)}** (\`${item.type}\`): ${item.riskScore}/100 ${item.riskBand} | ${item.reasonCategory} | Budget: ${item.budget.used}/${item.budget.limit} ${item.budget.unit} | Depends on: ${item.dependencies.length > 0 ? item.dependencies.map(escapeText).join(', ') : 'none'} | Validation: \`${item.validation}\``);
			}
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
		'Read-only portfolio planning: no remediation action, verification, rollout, push, or deploy was executed.',
	);
	return lines.join('\n');
}

function normalizeCandidates(candidates: readonly RemediationPortfolioCandidate[] | undefined): NormalizedCandidate[] {
	if (!Array.isArray(candidates)) {
		return [];
	}
	const ids = new Set<string>();
	const normalized: NormalizedCandidate[] = [];
	for (const candidate of candidates) {
		if (!candidate || typeof candidate !== 'object') {
			continue;
		}
		const id = normalizeId(candidate.id);
		if (!id || ids.has(id) || !STEP_TYPES.has(candidate.type)) {
			continue;
		}
		const riskScore = typeof candidate.riskScore === 'number' && Number.isFinite(candidate.riskScore)
			? Math.max(0, Math.min(100, Math.round(candidate.riskScore)))
			: 50;
		const riskBand = candidate.riskBand && BANDS.has(candidate.riskBand) ? candidate.riskBand : bandForScore(riskScore);
		const validation = candidate.validation !== undefined && VALIDATIONS.has(candidate.validation) ? candidate.validation : 'explicit_approval';
		const attempts = typeof candidate.attempts === 'number' && Number.isFinite(candidate.attempts) && candidate.attempts >= 0 ? Math.floor(candidate.attempts) : 0;
		ids.add(id);
		normalized.push({
			id,
			...(normalizeId(candidate.playbookId) ? { playbookId: candidate.playbookId } : {}),
			type: candidate.type,
			riskScore,
			riskBand,
			attempts,
			dependencies: normalizeReferences(candidate.dependencies),
			validation,
			approvalRequired: candidate.approvalRequired ?? validation !== 'none',
			manualReview: candidate.manualReview === true || validation === 'manual_review',
			budget: budgetFor(candidate.type, attempts),
		});
	}
	return normalized.slice(0, REMEDIATION_PORTFOLIO_MAX_CANDIDATES);
}

function budgetFor(type: RemediationPlaybookStepType, attempts: number): RemediationPortfolioBudget {
	if (type === 'retry') {
		return { used: attempts, limit: 2, remaining: Math.max(0, 2 - attempts), unit: 'attempt' };
	}
	if (type === 'rollout') {
		return { used: 0, limit: 3, remaining: 3, unit: 'run' };
	}
	return { used: 0, limit: 1, remaining: 1, unit: 'job' };
}

function toSelection(
	candidate: NormalizedCandidate,
	status: RemediationPortfolioSelection['status'],
	reasonCategory: RemediationPortfolioReasonCategory,
): RemediationPortfolioSelection {
	return {
		id: candidate.id,
		...(candidate.playbookId ? { playbookId: candidate.playbookId } : {}),
		type: candidate.type,
		status,
		riskScore: candidate.riskScore,
		riskBand: candidate.riskBand,
		dependencies: [...candidate.dependencies],
		validation: candidate.validation ?? 'explicit_approval',
		approvalRequired: candidate.approvalRequired ?? candidate.validation !== 'none',
		manualReview: candidate.manualReview === true || candidate.validation === 'manual_review',
		budget: { ...candidate.budget },
		reasonCategory,
	};
}

function summarizeBudget(selections: readonly RemediationPortfolioSelection[]): RemediationPortfolioMetrics['budget'] {
	const totals = {
		attempts: { used: 0, limit: 0, remaining: 0 },
		runs: { used: 0, limit: 0, remaining: 0 },
		jobs: { used: 0, limit: 0, remaining: 0 },
	};
	for (const selection of selections) {
		const key = selection.budget.unit === 'attempt' ? 'attempts' : selection.budget.unit === 'run' ? 'runs' : 'jobs';
		totals[key].used += selection.budget.used;
		totals[key].limit += selection.budget.limit;
		totals[key].remaining += selection.budget.remaining;
	}
	return totals;
}

function normalizeReferences(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const ids = value
		.map((entry: unknown) => normalizeId(entry))
		.filter((entry: unknown): entry is string => entry !== undefined);
	return [...new Set(ids)].slice(0, REMEDIATION_PORTFOLIO_MAX_REFERENCES);
}

function normalizeId(value: unknown): string | undefined {
	return typeof value === 'string' && REVIEW_CHANGE_SIMULATOR_ID_PATTERN.test(value) ? value : undefined;
}

function bandForScore(score: number): RemediationRiskBand {
	return score >= 80 ? 'critical' : score >= 55 ? 'high' : score >= 30 ? 'medium' : 'low';
}

function escapeText(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}
