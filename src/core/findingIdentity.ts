import { createHash } from 'crypto';
import type { FindingIdentity, Severity } from './types';

export function normalizeFindingMessage(message: string): string {
	return message
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`[^`]*`/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_#>|]/g, ' ')
		.replace(/\b(?:critical|high|medium|moderate|low|info|informational|severity|priority)\b/gi, ' ')
		.replace(/\s+(?:at|in|on|around|line)\s+[\w./-]+\.[a-z]{1,5}(?::\d+)?\b/gi, ' ')
		.replace(/[\w./-]+\.[a-z]{1,5}(?::\d+)?\b/gi, ' ')
		.replace(/\bline\s+\d+\b/gi, ' ')
		.replace(/[^a-z0-9\s]/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase()
		.slice(0, 240);
}

export function fingerprintFinding(finding: FindingIdentity): string {
	const file = (finding.file ?? '').replace(/\\/g, '/').toLowerCase();
	const payload = `${file}|${normalizeFindingMessage(finding.message)}`;
	return createHash('sha256').update(payload).digest('hex').slice(0, 20);
}

export function countFindings(findings: readonly Pick<FindingIdentity, 'severity'>[]): Record<Severity, number> {
	const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
	for (const finding of findings) {
		counts[finding.severity]++;
	}
	return counts;
}
