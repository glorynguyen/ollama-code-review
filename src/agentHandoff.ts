import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { getOllamaModel } from './utils';
import { getActiveProfileName } from './profiles';
import { providerRegistry } from './providers';
import {
	fingerprintFinding,
	normalizeReviewResult,
	type ReviewAnchor,
	type ValidatedStructuredReviewFinding,
	type ValidatedStructuredReviewResult,
} from './reviewFindings';
import type { Severity } from './github/commentMapper';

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

export interface VsCodeAgentHandoffOptions extends AgentHandoffOptions {
	metadata?: Partial<AgentHandoffMetadata>;
}

interface AddedLine {
	file: string;
	line: number;
	content: string;
}

const SCRIPT_PRIORITY = ['typecheck', 'check-types', 'lint', 'test:unit', 'test'];

export function resolveAgentHandoffVerificationCommands(options: {
	workspaceRoot?: string;
	configuredCommands?: string[];
	autoDetect?: boolean;
}): string[] {
	const configured = (options.configuredCommands ?? []).map(command => command.trim()).filter(Boolean);
	if (configured.length > 0) { return configured; }
	if (options.autoDetect === false || !options.workspaceRoot) { return []; }

	let packageJson: { scripts?: Record<string, string> };
	try {
		const parsed = JSON.parse(fs.readFileSync(path.join(options.workspaceRoot, 'package.json'), 'utf8')) as unknown;
		if (!parsed || typeof parsed !== 'object') { return []; }
		packageJson = parsed as { scripts?: Record<string, string> };
	} catch {
		return [];
	}

	const scripts = packageJson.scripts ?? {};
	const packageManager = detectPackageManager(options.workspaceRoot);
	return SCRIPT_PRIORITY
		.filter(name => typeof scripts[name] === 'string')
		.map(name => `${packageManager} run ${name}`);
}

export function createAgentHandoff(
	review: ValidatedStructuredReviewResult,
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
	const findingCounts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
	for (const finding of review.findings) {
		findingCounts[finding.severity]++;
	}

	return {
		schemaVersion: '1.0',
		provider: metadata.provider,
		model: metadata.model,
		profile: metadata.profile,
		diffSummary: options.diffSummary ?? '',
		findingCounts,
		findings: review.findings.map(finding => {
			const validAnchor = finding.anchorValidation.status === 'valid'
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
				evidence: evidenceForFinding(finding, validAnchor, addedLines),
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

export function createVsCodeAgentHandoff(
	review: ValidatedStructuredReviewResult,
	diff: string,
	context: vscode.ExtensionContext,
	options: VsCodeAgentHandoffOptions = {},
): AgentHandoff {
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const model = getOllamaModel(config);
	let provider = 'ollama';
	try {
		provider = providerRegistry.resolve(model).name;
	} catch {
		provider = 'ollama';
	}
	const metadata: AgentHandoffMetadata = {
		provider: options.metadata?.provider ?? provider,
		model: options.metadata?.model ?? model,
		profile: options.metadata?.profile ?? getActiveProfileName(context),
	};
	return createAgentHandoff(review, diff, metadata, {
		...options,
		workspaceRoot: options.workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
	});
}

export function createVsCodeAgentHandoffFromText(
	reviewText: string,
	diff: string,
	context: vscode.ExtensionContext,
	options: VsCodeAgentHandoffOptions = {},
): AgentHandoff {
	return createVsCodeAgentHandoff(normalizeReviewResult(reviewText, diff), diff, context, options);
}

function detectPackageManager(workspaceRoot: string): 'npm' | 'yarn' | 'pnpm' {
	if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) { return 'pnpm'; }
	if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) { return 'yarn'; }
	return 'npm';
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

function evidenceForFinding(
	finding: ValidatedStructuredReviewFinding,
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
	const evidence = finding.evidence.map(item => {
		const anchor = item.anchor ?? fallbackAnchor;
		const content = item.quote?.trim() || item.summary.trim();
		if (!anchor || !content) { return undefined; }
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
