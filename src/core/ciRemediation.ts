import { createHash } from 'crypto';
import type { AgentLoopFinding } from './agentLoop';

export class CiRemediationInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CiRemediationInputError';
	}
}

export interface CiRemediationSkippedResult {
	index: number;
	reason: string;
}

export interface CiRemediationPlan {
	findings: AgentLoopFinding[];
	skipped: CiRemediationSkippedResult[];
}

export interface CiRemediationParseOptions {
	includeNotes?: boolean;
}

export function parseSarifRemediation(input: unknown, options: CiRemediationParseOptions = {}): CiRemediationPlan {
	const document = parseInput(input);
	if (!isRecord(document) || !Array.isArray(document.runs)) {
		throw new CiRemediationInputError('CI remediation input must be a SARIF object with a runs array.');
	}
	const findings: AgentLoopFinding[] = [];
	const skipped: CiRemediationSkippedResult[] = [];
	const identifiers = new Set<string>();
	let sourceIndex = 0;

	for (const run of document.runs) {
		if (!isRecord(run) || !Array.isArray(run.results)) {
			throw new CiRemediationInputError('Each SARIF run must contain a results array.');
		}
		for (const value of run.results) {
			const index = sourceIndex++;
			if (!isRecord(value)) {
				skipped.push({ index, reason: 'Result must be an object.' });
				continue;
			}
			const level = typeof value.level === 'string' ? value.level.toLowerCase() : 'warning';
			if (level === 'none' || (level === 'note' && !options.includeNotes) || !['error', 'warning', 'note'].includes(level)) {
				skipped.push({ index, reason: `Result level ${level} is not actionable for remediation.` });
				continue;
			}
			const message = readMessage(value.message);
			if (!message) {
				skipped.push({ index, reason: 'Result message is empty.' });
				continue;
			}
			const location = readLocation(value.locations);
			if (!location) {
				skipped.push({ index, reason: 'Result needs a workspace-relative artifact URI and a positive startLine.' });
				continue;
			}
			const ruleId = typeof value.ruleId === 'string' ? value.ruleId.trim() : '';
			const id = createHash('sha256')
				.update([ruleId, location.file, location.line, message].join('|'))
					.digest('hex')
					.slice(0, 20);
			if (identifiers.has(id)) {
				skipped.push({ index, reason: 'Duplicate remediation finding.' });
				continue;
			}
			identifiers.add(id);
			findings.push({ id: `ci-${id}`, message, file: location.file, line: location.line });
		}
	}

	return { findings, skipped };
}

function parseInput(input: unknown): unknown {
	if (typeof input !== 'string') {
		return input;
	}
	try {
		return JSON.parse(input) as unknown;
	} catch {
		throw new CiRemediationInputError('CI remediation input must be valid SARIF JSON.');
	}
}

function readMessage(value: unknown): string | undefined {
	if (typeof value === 'string') {
		return value.trim() || undefined;
	}
	if (!isRecord(value)) {
		return undefined;
	}
	for (const key of ['text', 'markdown']) {
		const text = value[key];
		if (typeof text === 'string' && text.trim()) {
			return text.trim();
		}
	}
	return undefined;
}

function readLocation(value: unknown): { file: string; line: number } | undefined {
	if (!Array.isArray(value)) {
		return undefined;
	}
	for (const entry of value) {
		if (!isRecord(entry) || !isRecord(entry.physicalLocation)) {
			continue;
		}
		const physicalLocation = entry.physicalLocation;
		if (!isRecord(physicalLocation.artifactLocation) || !isRecord(physicalLocation.region)) {
			continue;
		}
		const uri = physicalLocation.artifactLocation.uri;
		const line = physicalLocation.region.startLine;
		if (typeof uri !== 'string' || typeof line !== 'number' || !Number.isInteger(line) || line < 1) {
			continue;
		}
		const file = normalizeArtifactUri(uri);
		if (file) {
			return { file, line };
		}
	}
	return undefined;
}

function normalizeArtifactUri(value: string): string | undefined {
	const uri = value.trim().replace(/\\/g, '/');
	if (!uri || uri.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(uri)) {
		return undefined;
	}
	const segments = uri.split('/');
	if (segments.some(segment => segment === '..')) {
		return undefined;
	}
	const normalized = segments.filter(segment => segment && segment !== '.').join('/');
	return normalized || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
