import { countFindings, fingerprintFinding } from './findingIdentity';
import { resolveAgentHandoffVerificationCommands } from './verification';
import type {
	AgentHandoff,
	AgentHandoffAnchor,
	AgentHandoffEvidence,
	AgentHandoffMetadata,
	AgentHandoffOptions,
	AgentHandoffPatch,
	HandoffFindingInput,
	ReviewAnchor,
	StructuredReviewFinding,
	StructuredReviewResult,
} from './types';

interface AddedLine {
	file: string;
	line: number;
	content: string;
}

export function createStructuredAgentHandoff(
	review: StructuredReviewResult,
	diff: string,
	metadata: AgentHandoffMetadata,
	options: AgentHandoffOptions = {},
): AgentHandoff {
	const commands = resolveAgentHandoffVerificationCommands({
		workspaceRoot: options.workspaceRoot,
		configuredCommands: options.verificationCommands,
		autoDetect: options.autoDetectVerification,
	});
	const addedLines = collectAddedLines(diff);

	return {
		schemaVersion: '1.0',
		provider: metadata.provider,
		model: metadata.model,
		profile: metadata.profile,
		diffSummary: options.diffSummary ?? '',
		findingCounts: countFindings(review.findings),
		findings: review.findings.map(finding => {
			const validAnchor = finding.anchorValidation?.status === 'valid'
				? finding.anchorValidation.normalizedAnchor
				: undefined;
			const message = [finding.title, finding.summary].filter(Boolean).join(': ');
			const identityFile = validAnchor?.file ?? finding.anchor?.file;
			const suggestion = finding.fix?.replacement ?? finding.fix?.patch;
			const anchor: AgentHandoffAnchor | undefined = validAnchor
				? {
					file: validAnchor.file,
					line: validAnchor.line,
					...(validAnchor.endLine !== undefined ? { endLine: validAnchor.endLine } : {}),
				}
				: undefined;
			return {
				id: fingerprintFinding({ severity: finding.severity, message, file: identityFile }),
				severity: finding.severity,
				message,
				...(validAnchor ? { file: validAnchor.file, line: validAnchor.line } : {}),
				evidence: evidenceForStructuredFinding(finding, validAnchor, addedLines),
				...(anchor ? { anchor } : {}),
				...(suggestion?.trim() ? { suggestedPatch: toPatch(suggestion) } : {}),
				verificationCommand: commands[0],
			};
		}),
		verification: {
			command: commands[0],
			commands,
		},
	};
}

export function createAgentHandoffFromFindings(
	findings: readonly HandoffFindingInput[],
	diff: string,
	metadata: AgentHandoffMetadata,
	options: AgentHandoffOptions = {},
): AgentHandoff {
	const commands = resolveAgentHandoffVerificationCommands({
		workspaceRoot: options.workspaceRoot,
		configuredCommands: options.verificationCommands,
		autoDetect: options.autoDetectVerification,
	});
	const addedLines = collectAddedLines(diff);

	return {
		schemaVersion: '1.0',
		provider: metadata.provider,
		model: metadata.model,
		profile: metadata.profile,
		diffSummary: options.diffSummary ?? '',
		findingCounts: countFindings(findings),
		findings: findings.map(finding => {
			const anchor = finding.file && finding.line !== undefined
				? {
					file: finding.file,
					line: finding.line,
					...(finding.endLine !== undefined ? { endLine: finding.endLine } : {}),
				}
				: undefined;
			return {
				id: finding.fingerprint,
				severity: finding.severity,
				message: finding.message,
				...(finding.file ? { file: finding.file } : {}),
				...(finding.line !== undefined ? { line: finding.line } : {}),
				evidence: evidenceForHandoffFinding(finding, addedLines),
				...(anchor ? { anchor } : {}),
				...(finding.suggestion?.trim() ? { suggestedPatch: toPatch(finding.suggestion) } : {}),
				verificationCommand: commands[0],
			};
		}),
		verification: {
			command: commands[0],
			commands,
		},
	};
}

function collectAddedLines(diff: string): AddedLine[] {
	const added: AddedLine[] = [];
	let currentFile: string | undefined;
	let newLine = 0;

	for (const line of diff.split('\n')) {
		if (line.startsWith('+++')) {
			const file = line.slice(4).trim().replace(/^b\//, '');
			currentFile = file === '/dev/null' ? undefined : file;
			continue;
		}
		const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
		if (hunk) {
			newLine = Number(hunk[1]);
			continue;
		}
		if (line.startsWith('+') && currentFile) {
			added.push({ file: currentFile, line: newLine, content: line.slice(1) });
			newLine++;
			continue;
		}
		if (line.startsWith(' ')) {
			newLine++;
		}
	}
	return added;
}

function evidenceForStructuredFinding(
	finding: StructuredReviewFinding,
	validAnchor: ReviewAnchor | undefined,
	addedLines: AddedLine[],
): AgentHandoffEvidence[] {
	if (validAnchor) {
		const fileLines = addedLines.filter(line => normalizePath(line.file) === normalizePath(validAnchor.file));
		const nearby = fileLines.filter(line => Math.abs(line.line - validAnchor.line) <= 3);
		const selected = nearby.length > 0 ? nearby : fileLines;
		if (selected.length > 0) {
			return selected.slice(0, 8).map(line => ({
				file: line.file,
				line: line.line,
				content: line.content,
			}));
		}
	}

	const fallbackAnchor = validAnchor ?? finding.anchor;
	const evidence = (finding.evidence ?? []).map(item => {
		const anchor = item.anchor ?? fallbackAnchor;
		const content = item.quote?.trim() || item.summary.trim();
		if (!anchor || !content) {
			return undefined;
		}
		return { file: anchor.file, line: anchor.line, content };
	}).filter((item): item is AgentHandoffEvidence => item !== undefined);
	if (evidence.length > 0) {
		return evidence.slice(0, 8);
	}
	if (fallbackAnchor) {
		return [{ file: fallbackAnchor.file, line: fallbackAnchor.line, content: finding.summary }];
	}
	return [];
}

function evidenceForHandoffFinding(
	finding: HandoffFindingInput,
	addedLines: AddedLine[],
): AgentHandoffEvidence[] {
	const fileLines = addedLines.filter(line => !finding.file || normalizePath(line.file) === normalizePath(finding.file));
	const targetLine = finding.line;
	const nearby = targetLine === undefined
		? fileLines
		: fileLines.filter(line => Math.abs(line.line - targetLine) <= 3);
	return (nearby.length > 0 ? nearby : fileLines).slice(0, 8);
}

function toPatch(suggestion: string): AgentHandoffPatch {
	const content = suggestion.trim();
	return {
		type: /(^diff --git |^@@ )/m.test(content) ? 'unified-diff' : 'replacement',
		content,
	};
}

function normalizePath(value: string | undefined): string {
	return (value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}
