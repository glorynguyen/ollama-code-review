/**
 * F-031: Review Findings Explorer — Barrel Exports
 */
export { FindingsTreeProvider } from './findingsTreeProvider';
export {
	STRUCTURED_REVIEW_SCHEMA_VERSION,
} from './types';
export {
	buildDiffAnchorIndex,
	filterReviewNoise,
	normalizeReviewResult,
	renderValidatedReviewMarkdown,
	toLegacyReviewFinding,
	validateReviewAnchor,
} from './structuredReview';
export type {
	AnchorValidationResult,
	AnchorValidationStatus,
	DiffAnchorIndex,
	DiffFileAnchors,
	IndexedFinding,
	ReviewAnchor,
	ReviewEvidenceItem,
	ReviewEvidenceKind,
	ReviewFixSuggestion,
	SeverityCounts,
	StructuredReviewFinding,
	StructuredReviewResult,
	StructuredReviewSchemaVersion,
	ValidatedStructuredReviewFinding,
	ValidatedStructuredReviewResult,
} from './types';
export type {
	ReviewNoiseFilterOptions,
	ReviewNoiseFilterResult,
} from './structuredReview';
export {
	FindingLifecycleStore,
	clearFindingSuppressions,
	createEmptyLifecycleState,
	fingerprintFinding,
	lifecycleSummary,
	markFindingResolved,
	normalizeFindingMessage,
	parseLifecycleState,
	pruneLifecycleState,
	reconcileFindingLifecycle,
	suppressFinding,
} from './lifecycle';
export type {
	FindingLifecycleInfo,
	FindingLifecycleResult,
	FindingLifecycleState,
	FindingLifecycleStatus,
	LifecycleRecord,
	SuppressionReason,
} from './lifecycle';

