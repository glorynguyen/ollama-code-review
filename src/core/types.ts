export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface FindingIdentity {
	severity: Severity;
	message: string;
	file?: string;
}

export interface ReviewAnchor {
	file: string;
	line: number;
	endLine?: number;
}

export interface ReviewEvidenceItem {
	anchor?: ReviewAnchor;
	quote?: string;
	summary: string;
}

export interface ReviewFixSuggestion {
	replacement?: string;
	patch?: string;
}

export interface AnchorValidationResult {
	status: string;
	normalizedAnchor?: ReviewAnchor;
}

export interface StructuredReviewFinding {
	severity: Severity;
	title: string;
	summary: string;
	anchor?: ReviewAnchor;
	anchorValidation?: AnchorValidationResult;
	evidence?: ReviewEvidenceItem[];
	fix?: ReviewFixSuggestion;
}

export interface StructuredReviewResult {
	findings: readonly StructuredReviewFinding[];
}

export interface HandoffFindingInput {
	fingerprint: string;
	severity: Severity;
	message: string;
	file?: string;
	line?: number;
	endLine?: number;
	suggestion?: string;
}

export interface AgentHandoffEvidence {
	file: string;
	line: number;
	content: string;
}

export interface AgentHandoffAnchor {
	file: string;
	line: number;
	endLine?: number;
}

export interface AgentHandoffPatch {
	type: 'replacement' | 'unified-diff';
	content: string;
}

export interface AgentHandoffFinding {
	id: string;
	severity: Severity;
	message: string;
	file?: string;
	line?: number;
	evidence: AgentHandoffEvidence[];
	anchor?: AgentHandoffAnchor;
	suggestedPatch?: AgentHandoffPatch;
	verificationCommand?: string;
}

export interface AgentHandoffMetadata {
	provider: string;
	model: string;
	profile: string;
}

export interface AgentHandoff {
	schemaVersion: '1.0';
	provider: string;
	model: string;
	profile: string;
	diffSummary: string;
	findingCounts: Record<Severity, number>;
	findings: AgentHandoffFinding[];
	verification: {
		command?: string;
		commands: string[];
	};
}

export interface AgentHandoffOptions {
	diffSummary?: string;
	workspaceRoot?: string;
	verificationCommands?: string[];
	autoDetectVerification?: boolean;
}

export interface VerificationCommandOptions {
	workspaceRoot?: string;
	configuredCommands?: string[];
	autoDetect?: boolean;
}
