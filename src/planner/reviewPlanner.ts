/**
 * Adaptive Review Planner.
 *
 * Uses local, deterministic signals from the diff to decide how much review
 * effort a change deserves. The plan can adjust the active profile and is
 * surfaced before a review so users understand why a deep review was chosen.
 */

export type ReviewMode = 'fast' | 'standard' | 'agentic';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface ReviewPlanInput {
	diff: string;
	files: string[];
	languages: string[];
	activeProfile: string;
	model?: string;
	contextWindow?: number;
	historicalHotspots?: string[];
}

export interface ReviewPlan {
	riskScore: number;
	riskLevel: RiskLevel;
	mode: ReviewMode;
	recommendedProfile: string;
	contextFiles: number;
	dependencyScan: boolean;
	runVerification: boolean;
	reasons: string[];
	summary: string;
	promptContext: string;
}

const SENSITIVE_PATH_PATTERNS = [
	/(^|\/)auth\//i,
	/(^|\/)security\//i,
	/(^|\/)payment/i,
	/(^|\/)billing/i,
	/(^|\/)crypto/i,
	/(^|\/)session/i,
	/(^|\/)token/i,
	/(^|\/)secret/i,
	/(^|\/)permission/i,
	/(^|\/)oauth/i,
	/(^|\/)jwt/i,
	/(^|\/)middleware/i,
	/\.env/i,
];

const PERFORMANCE_PATH_PATTERNS = [
	/(^|\/)database/i,
	/(^|\/)query/i,
	/(^|\/)cache/i,
	/(^|\/)worker/i,
	/(^|\/)stream/i,
	/(^|\/)migration/i,
	/(^|\/)index/i,
];

const DEPENDENCY_FILE_PATTERNS = [
	/(^|\/)package\.json$/i,
	/(^|\/)package-lock\.json$/i,
	/(^|\/)yarn\.lock$/i,
	/(^|\/)pnpm-lock\.yaml$/i,
	/(^|\/)requirements\.txt$/i,
	/(^|\/)pyproject\.toml$/i,
	/(^|\/)poetry\.lock$/i,
	/(^|\/)Gemfile(\.lock)?$/i,
	/(^|\/)go\.(mod|sum)$/i,
	/(^|\/)Cargo\.(toml|lock)$/i,
];

const TEST_FILE_PATTERN = /(^|\/)(tests?|__tests__|specs?)\//i;

export function planReview(input: ReviewPlanInput): ReviewPlan {
	let score = 10;
	const reasons: string[] = [];
	const files = input.files.filter(Boolean);
	const diffLength = input.diff.length;

	if (diffLength > 60_000) {
		score += 25;
		reasons.push('Large diff (>60k characters)');
	} else if (diffLength > 20_000) {
		score += 15;
		reasons.push('Medium-large diff (>20k characters)');
	}

	if (files.length > 20) {
		score += 20;
		reasons.push(files.length + ' files changed');
	} else if (files.length > 5) {
		score += 10;
		reasons.push(files.length + ' files changed');
	}

	const sensitiveFiles = files.filter(file => SENSITIVE_PATH_PATTERNS.some(pattern => pattern.test(file)));
	if (sensitiveFiles.length > 0) {
		score += Math.min(30, 15 + sensitiveFiles.length * 5);
		reasons.push('Security-sensitive files: ' + sensitiveFiles.slice(0, 3).join(', '));
	}

	const dependencyFiles = files.filter(file => DEPENDENCY_FILE_PATTERNS.some(pattern => pattern.test(file)));
	if (dependencyFiles.length > 0) {
		score += 15;
		reasons.push('Dependency manifests changed');
	}

	const codeFiles = files.filter(file => !TEST_FILE_PATTERN.test(file) && !DEPENDENCY_FILE_PATTERNS.some(pattern => pattern.test(file)));
	const testFiles = files.filter(file => TEST_FILE_PATTERN.test(file));
	if (codeFiles.length > 0 && testFiles.length === 0) {
		score += 8;
		reasons.push('Code changed without accompanying tests');
	} else if (testFiles.length > 0) {
		score -= 5;
		reasons.push('Tests updated alongside code');
	}

	const hotspots = (input.historicalHotspots ?? []).filter(hotspot => files.includes(hotspot));
	if (hotspots.length > 0) {
		score += Math.min(16, hotspots.length * 8);
		reasons.push('Historical hotspot files: ' + hotspots.slice(0, 3).join(', '));
	}

	if (input.languages.length > 3) {
		score += 5;
		reasons.push('Multiple languages in one change');
	}

	if (/BREAKING[ _-]?CHANGE|public\s+(?:class|interface|function|method)|export\s+(?:default\s+)?(?:class|interface|function)/i.test(input.diff)) {
		score += 8;
		reasons.push('Potential public API or breaking change');
	}

	score = Math.max(0, Math.min(100, score));
	const riskLevel: RiskLevel = score >= 75 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
	const mode: ReviewMode = riskLevel === 'critical' || riskLevel === 'high'
		? 'agentic'
		: riskLevel === 'medium' ? 'standard' : 'fast';

	const performanceFiles = files.filter(file => PERFORMANCE_PATH_PATTERNS.some(pattern => pattern.test(file)));
	const recommendedProfile = sensitiveFiles.length > 0
		? 'security'
		: performanceFiles.length > 0 ? 'performance' : input.activeProfile;

	const contextFiles = mode === 'agentic' ? 16 : mode === 'standard' ? 10 : 4;
	const dependencyScan = dependencyFiles.length > 0 || files.some(file => DEPENDENCY_FILE_PATTERNS.some(pattern => pattern.test(file)));
	const runVerification = riskLevel !== 'low';

	const summaryParts = [
		riskLevel.toUpperCase() + ' risk (' + score + '/100)',
		mode + ' review',
		recommendedProfile + ' profile',
		contextFiles + ' context files',
	];
	const summary = summaryParts.join(' · ');
	const promptContext = [
		'## Adaptive Review Plan',
		'- Risk level: ' + riskLevel + ' (' + score + '/100)',
		'- Review mode: ' + mode,
		'- Recommended profile: ' + recommendedProfile,
		'- Focus reasons: ' + (reasons.length > 0 ? reasons.join('; ') : 'No elevated risk signals detected.'),
	].join('\n');

	return {
		riskScore: score,
		riskLevel,
		mode,
		recommendedProfile,
		contextFiles,
		dependencyScan,
		runVerification,
		reasons,
		summary,
		promptContext,
	};
}

export function formatReviewPlan(plan: ReviewPlan): string {
	const lines = [
		'# Adaptive Review Plan',
		'',
		'**' + plan.summary + '**',
		'',
		'| Signal | Recommendation |',
		'|---|---|',
		'| Risk | ' + plan.riskLevel + ' (' + plan.riskScore + '/100) |',
		'| Review mode | ' + plan.mode + ' |',
		'| Profile | ' + plan.recommendedProfile + ' |',
		'| Context files | ' + plan.contextFiles + ' |',
		'| Dependency scan | ' + (plan.dependencyScan ? 'yes' : 'no') + ' |',
		'| Run verification | ' + (plan.runVerification ? 'yes' : 'no') + ' |',
		'',
		'## Why',
		'',
	];
	if (plan.reasons.length === 0) {
		lines.push('- No elevated risk signals detected.');
	} else {
		lines.push(...plan.reasons.map(reason => '- ' + reason));
	}
	return lines.join('\n') + '\n';
}
