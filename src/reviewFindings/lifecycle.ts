/**
 * Finding Lifecycle & Learned Suppression.
 *
 * Findings get a stable fingerprint so the extension can distinguish new,
 * recurring, resolved, and intentionally suppressed issues across reviews.
 * The store is deliberately free of VS Code imports so it can be unit tested
 * in the plain Node test suite.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { ReviewFinding, Severity } from '../github/commentMapper';

export type FindingLifecycleStatus = 'new' | 'recurring' | 'resolved' | 'dismissed' | 'accepted-risk';
export type SuppressionReason = 'false-positive' | 'intentional' | 'accepted-risk' | 'out-of-scope';

export interface LifecycleRecord {
	fingerprint: string;
	severity: Severity;
	file?: string;
	line?: number;
	message: string;
	status: 'active' | 'resolved' | 'suppressed';
	firstSeen: string;
	lastSeen: string;
	resolvedAt?: string;
	dismissReason?: SuppressionReason;
	dismissalNote?: string;
	expiresAt?: string;
}

export interface FindingLifecycleState {
	version: 1;
	records: Record<string, LifecycleRecord>;
}

export interface FindingLifecycleInfo {
	fingerprint: string;
	status: FindingLifecycleStatus;
	firstSeen: string;
	lastSeen: string;
	dismissReason?: SuppressionReason;
	dismissalNote?: string;
	expiresAt?: string;
	suppressed: boolean;
}

export interface FindingLifecycleResult {
	state: FindingLifecycleState;
	infos: Map<string, FindingLifecycleInfo>;
	visibleFindings: ReviewFinding[];
	suppressedFindings: ReviewFinding[];
	newCount: number;
	recurringCount: number;
	resolvedCount: number;
	suppressedCount: number;
	resolved: LifecycleRecord[];
}

const MAX_RECORDS = 5000;
const RESOLVED_RETENTION_DAYS = 90;

export function createEmptyLifecycleState(): FindingLifecycleState {
	return { version: 1, records: {} };
}

/**
 * Normalize a finding message so line shifts, markdown decoration, and
 * severity prefixes do not change the identity of the same issue.
 *
 * Keep this algorithm in sync with packages/cli/src/findings.ts.
 */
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

export function fingerprintFinding(finding: Pick<ReviewFinding, 'severity' | 'message' | 'file'>): string {
	const file = (finding.file ?? '').replace(/\\/g, '/').toLowerCase();
	const payload = `${file}|${normalizeFindingMessage(finding.message)}`;
	return createHash('sha256').update(payload).digest('hex').slice(0, 20);
}

export function parseLifecycleState(text: string): FindingLifecycleState {
	const parsed = JSON.parse(text) as Partial<FindingLifecycleState>;
	if (!parsed || typeof parsed !== 'object' || !parsed.records || typeof parsed.records !== 'object') {
		return createEmptyLifecycleState();
	}
	const records: Record<string, LifecycleRecord> = {};
	for (const [fingerprint, value] of Object.entries(parsed.records)) {
		if (!value || typeof value !== 'object') { continue; }
		const record = value as Partial<LifecycleRecord>;
		if (typeof record.message !== 'string' || typeof record.firstSeen !== 'string' || typeof record.lastSeen !== 'string') {
			continue;
		}
		records[fingerprint] = {
			fingerprint,
			severity: normalizeSeverity(record.severity),
			file: typeof record.file === 'string' ? record.file : undefined,
			line: typeof record.line === 'number' ? record.line : undefined,
			message: record.message,
			status: record.status === 'resolved' || record.status === 'suppressed' ? record.status : 'active',
			firstSeen: record.firstSeen,
			lastSeen: record.lastSeen,
			resolvedAt: typeof record.resolvedAt === 'string' ? record.resolvedAt : undefined,
			dismissReason: isSuppressionReason(record.dismissReason) ? record.dismissReason : undefined,
			dismissalNote: typeof record.dismissalNote === 'string' ? record.dismissalNote : undefined,
			expiresAt: typeof record.expiresAt === 'string' ? record.expiresAt : undefined,
		};
	}
	return { version: 1, records };
}

function normalizeSeverity(value: unknown): Severity {
	if (value === 'critical' || value === 'high' || value === 'medium' || value === 'low' || value === 'info') {
		return value;
	}
	return 'info';
}

function isSuppressionReason(value: unknown): value is SuppressionReason {
	return value === 'false-positive' || value === 'intentional' || value === 'accepted-risk' || value === 'out-of-scope';
}

function isExpired(record: LifecycleRecord, now: Date): boolean {
	if (!record.expiresAt) { return false; }
	const expiry = Date.parse(record.expiresAt);
	return Number.isFinite(expiry) && expiry <= now.getTime();
}

function statusFromRecord(record: LifecycleRecord): FindingLifecycleStatus {
	if (record.status === 'suppressed') {
		return record.dismissReason === 'accepted-risk' ? 'accepted-risk' : 'dismissed';
	}
	if (record.status === 'resolved') { return 'resolved'; }
	return 'recurring';
}

/**
 * Reconcile the current review findings against the previous lifecycle state.
 * This mutates and returns a new state object; the caller is responsible for
 * persisting it.
 */
export function reconcileFindingLifecycle(
	findings: readonly ReviewFinding[],
	previous: FindingLifecycleState | undefined,
	now: Date = new Date(),
): FindingLifecycleResult {
	const state: FindingLifecycleState = {
		version: 1,
		records: { ...(previous?.records ?? {}) },
	};
	const nowIso = now.toISOString();
	const seen = new Set<string>();
	const infos = new Map<string, FindingLifecycleInfo>();
	const visibleFindings: ReviewFinding[] = [];
	const suppressedFindings: ReviewFinding[] = [];
	let newCount = 0;
	let recurringCount = 0;
	let resolvedCount = 0;
	let suppressedCount = 0;
	const resolved: LifecycleRecord[] = [];

	for (const finding of findings) {
		const fingerprint = fingerprintFinding(finding);
		if (seen.has(fingerprint)) { continue; }
		seen.add(fingerprint);

		const existing = state.records[fingerprint];
		if (existing) {
			existing.severity = finding.severity;
			existing.file = finding.file;
			existing.line = finding.line;
			existing.message = finding.message;
			existing.lastSeen = nowIso;

			if (existing.status === 'suppressed' && !isExpired(existing, now)) {
				infos.set(fingerprint, {
					fingerprint,
					status: statusFromRecord(existing),
					firstSeen: existing.firstSeen,
					lastSeen: existing.lastSeen,
					dismissReason: existing.dismissReason,
					dismissalNote: existing.dismissalNote,
					expiresAt: existing.expiresAt,
					suppressed: true,
				});
				suppressedFindings.push(finding);
				suppressedCount++;
				continue;
			}

			if (existing.status === 'suppressed') {
				// An expired suppression becomes active again.
				existing.status = 'active';
				existing.dismissReason = undefined;
				existing.dismissalNote = undefined;
				existing.expiresAt = undefined;
			}

			existing.status = 'active';
			existing.resolvedAt = undefined;
			infos.set(fingerprint, {
				fingerprint,
				status: 'recurring',
				firstSeen: existing.firstSeen,
				lastSeen: existing.lastSeen,
				suppressed: false,
			});
			visibleFindings.push(finding);
			recurringCount++;
		} else {
			state.records[fingerprint] = {
				fingerprint,
				severity: finding.severity,
				file: finding.file,
				line: finding.line,
				message: finding.message,
				status: 'active',
				firstSeen: nowIso,
				lastSeen: nowIso,
			};
			infos.set(fingerprint, {
				fingerprint,
				status: 'new',
				firstSeen: nowIso,
				lastSeen: nowIso,
				suppressed: false,
			});
			visibleFindings.push(finding);
			newCount++;
		}
	}

	for (const record of Object.values(state.records)) {
		if (seen.has(record.fingerprint)) { continue; }
		if (record.status === 'active') {
			record.status = 'resolved';
			record.resolvedAt = nowIso;
			resolved.push(record);
			resolvedCount++;
		}
	}

	const pruned = pruneLifecycleState(state, now);
	return {
		state: pruned,
		infos,
		visibleFindings,
		suppressedFindings,
		newCount,
		recurringCount,
		resolvedCount,
		suppressedCount,
		resolved,
	};
}

export function suppressFinding(
	state: FindingLifecycleState,
	finding: ReviewFinding,
	reason: SuppressionReason,
	options: { note?: string; expiresAt?: string; now?: Date } = {},
): FindingLifecycleState {
	const fingerprint = fingerprintFinding(finding);
	const nowIso = (options.now ?? new Date()).toISOString();
	const existing = state.records[fingerprint];
	state.records[fingerprint] = {
		fingerprint,
		severity: finding.severity,
		file: finding.file,
		line: finding.line,
		message: finding.message,
		status: 'suppressed',
		firstSeen: existing?.firstSeen ?? nowIso,
		lastSeen: nowIso,
		dismissReason: reason,
		dismissalNote: options.note,
		expiresAt: options.expiresAt,
	};
	return state;
}

export function markFindingResolved(state: FindingLifecycleState, finding: ReviewFinding, now: Date = new Date()): FindingLifecycleState {
	const fingerprint = fingerprintFinding(finding);
	const record = state.records[fingerprint];
	if (record) {
		record.status = 'resolved';
		record.resolvedAt = now.toISOString();
		record.lastSeen = now.toISOString();
	}
	return state;
}

export function clearFindingSuppressions(state: FindingLifecycleState): number {
	let cleared = 0;
	for (const record of Object.values(state.records)) {
		if (record.status === 'suppressed') {
			record.status = 'active';
			record.dismissReason = undefined;
			record.dismissalNote = undefined;
			record.expiresAt = undefined;
			cleared++;
		}
	}
	return cleared;
}

export function pruneLifecycleState(state: FindingLifecycleState, now: Date = new Date()): FindingLifecycleState {
	const cutoff = now.getTime() - RESOLVED_RETENTION_DAYS * 24 * 60 * 60 * 1000;
	const entries = Object.entries(state.records)
		.filter(([, record]) => {
			if (record.status !== 'resolved') { return true; }
			const lastSeen = Date.parse(record.lastSeen);
			return !Number.isFinite(lastSeen) || lastSeen >= cutoff;
		})
		.sort(([, a], [, b]) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen))
		.slice(0, MAX_RECORDS);
	return { version: 1, records: Object.fromEntries(entries) };
}

export function lifecycleSummary(result: FindingLifecycleResult): string {
	const parts = [
		`${result.newCount} new`,
		`${result.recurringCount} recurring`,
		`${result.resolvedCount} resolved`,
	];
	if (result.suppressedCount > 0) { parts.push(`${result.suppressedCount} suppressed`); }
	return parts.join(' · ');
}

/**
 * File-backed lifecycle store. Suppressions are workspace-scoped when the
 * caller passes workspace storage, falling back to global storage.
 */
export class FindingLifecycleStore {
	private readonly _filePath: string | undefined;
	private _state: FindingLifecycleState;

	constructor(storagePath: string | undefined) {
		this._filePath = storagePath ? path.join(storagePath, 'finding-lifecycle.json') : undefined;
		this._state = this.load();
	}

	load(): FindingLifecycleState {
		if (!this._filePath) { return createEmptyLifecycleState(); }
		try {
			if (!fs.existsSync(this._filePath)) { return createEmptyLifecycleState(); }
			return parseLifecycleState(fs.readFileSync(this._filePath, 'utf-8'));
		} catch {
			return createEmptyLifecycleState();
		}
	}

	private save(): void {
		if (!this._filePath) { return; }
		try {
			fs.mkdirSync(path.dirname(this._filePath), { recursive: true });
			fs.writeFileSync(this._filePath, JSON.stringify(this._state, null, 2), 'utf-8');
		} catch {
			// Non-fatal: lifecycle data remains in memory for this session.
		}
	}

	reconcile(findings: readonly ReviewFinding[], now: Date = new Date()): FindingLifecycleResult {
		const result = reconcileFindingLifecycle(findings, this._state, now);
		this._state = result.state;
		this.save();
		return result;
	}

	suppress(finding: ReviewFinding, reason: SuppressionReason, note?: string, expiresAt?: string): void {
		this._state = suppressFinding(this._state, finding, reason, { note, expiresAt });
		this.save();
	}

	markResolved(finding: ReviewFinding): void {
		this._state = markFindingResolved(this._state, finding);
		this.save();
	}

	clearSuppressions(): number {
		const cleared = clearFindingSuppressions(this._state);
		this.save();
		return cleared;
	}

	getState(): FindingLifecycleState {
		return this._state;
	}

	exportBaseline(): { version: 1; generatedAt: string; findings: Array<{ fingerprint: string; severity: Severity; file?: string; message: string; status: 'active' | 'suppressed'; reason?: SuppressionReason; expiresAt?: string }> } {
		return {
			version: 1,
			generatedAt: new Date().toISOString(),
			findings: Object.values(this._state.records)
				.filter(record => record.status !== 'resolved')
				.map(record => ({
					fingerprint: record.fingerprint,
					severity: record.severity,
					file: record.file,
					message: record.message,
					status: record.status === 'suppressed' ? 'suppressed' as const : 'active' as const,
					reason: record.dismissReason,
					expiresAt: record.expiresAt,
				})),
		};
	}
}
