/**
 * F-036: TODO / FIXME finder in staged diffs.
 *
 * Deterministic, local scan for unresolved markers in added lines. The
 * results are merged into the review and the Findings Explorer.
 */

import type { ValidatedStructuredReviewFinding } from './reviewFindings';

export type TodoMarker = string;

export interface TodoFinding {
	file: string;
	line: number;
	marker: string;
	text: string;
	severity: 'low' | 'medium';
}

export const DEFAULT_TODO_MARKERS = ['TODO', 'FIXME', 'HACK', 'XXX'];

export function scanDiffForTodoMarkers(
	diff: string,
	markers: readonly string[] = DEFAULT_TODO_MARKERS,
): TodoFinding[] {
	const normalizedMarkers = markers.map(marker => marker.trim()).filter(Boolean);
	if (normalizedMarkers.length === 0) { return []; }
	const pattern = new RegExp('\\b(' + normalizedMarkers.map(escapeRegExp).join('|') + ')\\b');
	const findings: TodoFinding[] = [];
	let file: string | undefined;
	let line: number | undefined;

	for (const diffLine of diff.split('\n')) {
		const fileMatch = diffLine.match(/^\+\+\+ b\/(.+)$/);
		if (fileMatch) {
			file = fileMatch[1].trim();
			line = undefined;
			continue;
		}
		const hunkMatch = diffLine.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
		if (hunkMatch) {
			line = parseInt(hunkMatch[1], 10);
			continue;
		}
		if (!file || line === undefined) { continue; }

		if (diffLine.startsWith('+') && !diffLine.startsWith('+++')) {
			const content = diffLine.slice(1);
			const match = content.match(pattern);
			if (match) {
				const marker = match[1];
				findings.push({
					file,
					line,
					marker,
					text: content.trim(),
					severity: marker === 'TODO' || marker === 'XXX' ? 'low' : 'medium',
				});
			}
			line++;
		} else if (diffLine.startsWith(' ') || diffLine === '') {
			line++;
		}
	}

	return findings;
}

export function toStructuredTodoFindings(findings: readonly TodoFinding[]): ValidatedStructuredReviewFinding[] {
	return findings.map((finding, index) => ({
		id: 'todo-' + index + '-' + finding.file + '-' + finding.line,
		severity: finding.severity,
		title: finding.marker + ' left in changed code',
		summary: finding.marker + ' at ' + finding.file + ':' + finding.line + ' — ' + finding.text,
		confidence: 1,
		category: 'Code Hygiene',
		anchor: { file: finding.file, line: finding.line },
		evidence: [{ kind: 'diff', summary: 'Added line contains an unresolved ' + finding.marker + ' marker.' }],
		fix: { summary: 'Resolve the ' + finding.marker + ' before merging, or link it to a tracked issue.' },
		anchorValidation: {
			status: 'valid',
			normalizedAnchor: { file: finding.file, line: finding.line },
		},
	}));
}

export function renderTodoMarkdown(findings: readonly TodoFinding[]): string {
	if (findings.length === 0) { return ''; }
	const items = findings.map(finding =>
		'- **' + capitalize(finding.severity) + '**: ' + finding.marker + ' at `' + finding.file + ':' + finding.line + '` — ' + finding.text,
	);
	return '## TODO / FIXME Markers\n\n' + items.join('\n') + '\n\n---\n\n';
}

function capitalize(value: string): string {
	return value.charAt(0).toUpperCase() + value.slice(1);
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
