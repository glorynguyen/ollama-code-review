/**
 * CI Review Gate 2.0 — structured finding parsing for the headless CLI.
 *
 * The extension already produces structured findings, but the CLI receives
 * free-form model output. This module first accepts a JSON review payload when
 * the model emits one, then falls back to the same Markdown heuristics used by
 * the extension so CI output remains usable with smaller local models.
 */

import { createHash } from 'crypto';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface CliFinding {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  endLine?: number;
  suggestion?: string;
  category?: string;
  confidence?: number;
  fingerprint: string;
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function severityRank(severity: Severity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

/**
 * Normalize a finding message so line shifts, markdown decoration, and
 * severity prefixes do not change the identity of the same issue.
 *
 * Keep this algorithm in sync with src/reviewFindings/lifecycle.ts and
 * src/supplyChain/*. Everyone that compares findings across runs must agree.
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

export function fingerprintFinding(finding: Pick<CliFinding, 'severity' | 'message' | 'file'>): string {
  const file = (finding.file ?? '').replace(/\\/g, '/').toLowerCase();
  const payload = `${file}|${normalizeFindingMessage(finding.message)}`;
  return createHash('sha256').update(payload).digest('hex').slice(0, 20);
}

export function createFinding(input: {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  endLine?: number;
  suggestion?: string;
  category?: string;
  confidence?: number;
}): CliFinding {
  return {
    severity: input.severity,
    message: input.message.trim(),
    file: input.file,
    line: input.line,
    endLine: input.endLine,
    suggestion: input.suggestion,
    category: input.category,
    confidence: input.confidence,
    fingerprint: fingerprintFinding(input),
  };
}

export function extractDiffFiles(diff: string): string[] {
  const files = new Set<string>();
  for (const line of diff.split('\n')) {
    const match = line.match(/^\+\+\+ b\/(.+)$/);
    if (match) {
      files.add(match[1].trim());
    }
  }
  return [...files];
}

function normalizeSeverity(value: unknown): Severity | undefined {
  if (typeof value !== 'string') { return undefined; }
  const normalized = value.toLowerCase().trim();
  if (normalized === 'critical' || normalized === 'blocker') { return 'critical'; }
  if (normalized === 'high' || normalized === 'major' || normalized === 'error') { return 'high'; }
  if (normalized === 'medium' || normalized === 'moderate' || normalized === 'warning') { return 'medium'; }
  if (normalized === 'low' || normalized === 'minor') { return 'low'; }
  if (normalized === 'info' || normalized === 'informational' || normalized === 'note') { return 'info'; }
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) { return Math.max(1, Math.floor(value)); }
  if (typeof value === 'string' && /^\d+$/.test(value)) { return Math.max(1, parseInt(value, 10)); }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeStructuredFinding(value: unknown): CliFinding | undefined {
  if (!value || typeof value !== 'object') { return undefined; }
  const record = value as Record<string, unknown>;
  const severity = normalizeSeverity(record.severity) ?? normalizeSeverity(record.level);
  if (!severity) { return undefined; }

  const anchor = record.anchor && typeof record.anchor === 'object'
    ? record.anchor as Record<string, unknown>
    : undefined;
  const location = record.location && typeof record.location === 'object'
    ? record.location as Record<string, unknown>
    : undefined;
  const fix = record.fix && typeof record.fix === 'object'
    ? record.fix as Record<string, unknown>
    : undefined;

  const title = asString(record.title);
  const summary = asString(record.summary) ?? asString(record.message) ?? asString(record.description);
  const message = [title, summary].filter(Boolean).join(': ') || asString(record.details);
  if (!message) { return undefined; }

  const file = asString(record.file) ??
    asString(record.path) ??
    asString(anchor?.file) ??
    asString(location?.file) ??
    asString(location?.path);
  const line = asNumber(record.line) ??
    asNumber(anchor?.line) ??
    asNumber(location?.line) ??
    asNumber(location?.startLine);
  const endLine = asNumber(record.endLine) ??
    asNumber(anchor?.endLine) ??
    asNumber(location?.endLine);

  return createFinding({
    severity,
    message,
    file,
    line,
    endLine,
    suggestion: asString(record.suggestion) ?? asString(fix?.summary) ?? asString(fix?.replacement),
    category: asString(record.category),
    confidence: typeof record.confidence === 'number' ? record.confidence : undefined,
  });
}

function collectJsonCandidates(text: string): unknown[] {
  const candidates: unknown[] = [];
  const fenced = text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
  for (const match of fenced) {
    const raw = match[1].trim();
    if (raw.startsWith('{') || raw.startsWith('[')) {
      try { candidates.push(JSON.parse(raw)); } catch { /* not JSON */ }
    }
  }

  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { candidates.push(JSON.parse(trimmed)); } catch { /* not JSON */ }
  }
  return candidates;
}

function findingsFromJson(value: unknown): CliFinding[] {
  if (Array.isArray(value)) {
    return value.map(normalizeStructuredFinding).filter((f): f is CliFinding => Boolean(f));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const findings = record.findings ?? (record.review && typeof record.review === 'object'
      ? (record.review as Record<string, unknown>).findings
      : undefined);
    if (Array.isArray(findings)) {
      return findings.map(normalizeStructuredFinding).filter((f): f is CliFinding => Boolean(f));
    }
    const single = normalizeStructuredFinding(value);
    if (single) { return [single]; }
  }
  return [];
}

function splitIntoSections(markdown: string): string[] {
  const sections: string[] = [];
  let current: string[] = [];

  for (const line of markdown.split('\n')) {
    const startsSection =
      /^#{1,4}\s+\d+\.?\s/.test(line) ||
      /^#{1,4}\s+\*\*/.test(line) ||
      /^\d+\.\s+\*\*/.test(line) ||
      /^[-*]\s+\*\*(?:Critical|High|Medium|Low|Info|Bug|Security|Performance|Issue)/i.test(line);

    if (startsSection && current.length > 0) {
      sections.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) { sections.push(current.join('\n')); }
  return sections.length > 0 ? sections : [markdown];
}

function detectMarkdownSeverity(text: string): Severity {
  const explicitPatterns: Array<[Severity, RegExp]> = [
    ['critical', /\b(?:severity|priority)\s*[:\-]\s*critical\b/i],
    ['critical', /\[CRITICAL\]/i],
    ['critical', /(?:^|\n)\s*(?:#{1,4}|[-*])\s*(?:\*\*)?Critical(?:\*\*)?\b/i],
    ['critical', /🔴/],
    ['high', /\b(?:severity|priority)\s*[:\-]\s*high\b/i],
    ['high', /\[HIGH\]/i],
    ['high', /(?:^|\n)\s*(?:#{1,4}|[-*])\s*(?:\*\*)?High(?:\*\*)?\b/i],
    ['high', /🟠/],
    ['medium', /\b(?:severity|priority)\s*[:\-]\s*medium\b/i],
    ['medium', /\[MEDIUM\]/i],
    ['medium', /(?:^|\n)\s*(?:#{1,4}|[-*])\s*(?:\*\*)?Medium(?:\*\*)?\b/i],
    ['medium', /🟡/],
    ['low', /\b(?:severity|priority)\s*[:\-]\s*low\b/i],
    ['low', /\[LOW\]/i],
    ['low', /(?:^|\n)\s*(?:#{1,4}|[-*])\s*(?:\*\*)?Low(?:\*\*)?\b/i],
    ['low', /🟢/],
    ['info', /\b(?:severity|priority)\s*[:\-]\s*(?:info|informational|note)\b/i],
    ['info', /\[INFO\]/i],
    ['info', /⚪/],
  ];

  for (const [severity, pattern] of explicitPatterns) {
    if (pattern.test(text)) { return severity; }
  }

  const lower = text.toLowerCase();
  if (/\b(?:critical|vulnerability|injection|xss|csrf|rce|remote code execution)\b/.test(lower)) { return 'critical'; }
  if (/\b(?:severe|crash|data loss|security|unsafe|exploit)\b/.test(lower)) { return 'high'; }
  if (/\b(?:performance|inefficient|race condition|memory leak|deadlock)\b/.test(lower)) { return 'medium'; }
  if (/\b(?:minor|nitpick|style|naming|readability)\b/.test(lower)) { return 'low'; }
  return 'info';
}

function resolveFileReference(file: string, knownFiles: Set<string>): string | undefined {
  const cleaned = file.replace(/^\.\//, '').replace(/\\/g, '/');
  if (knownFiles.size === 0) { return cleaned; }
  if (knownFiles.has(cleaned)) { return cleaned; }
  for (const known of knownFiles) {
    if (known.endsWith(`/${cleaned}`)) { return known; }
  }
  return undefined;
}

function detectFileReference(text: string, knownFiles: Set<string>): { file: string; line?: number } | undefined {
  const backtickWithLine = text.match(/`([^`]+\.[a-zA-Z]{1,8}):(\d+)`/);
  if (backtickWithLine) {
    const file = resolveFileReference(backtickWithLine[1], knownFiles);
    if (file) { return { file, line: parseInt(backtickWithLine[2], 10) }; }
  }

  const lineMatch = text.match(/\bline\s+(\d+)\b/i);
  const line = lineMatch ? parseInt(lineMatch[1], 10) : undefined;
  const backtickFile = text.match(/`([^`]+\.[a-zA-Z]{1,8})`/);
  if (backtickFile) {
    const file = resolveFileReference(backtickFile[1], knownFiles);
    if (file) { return { file, line }; }
  }

  const boldFile = text.match(/\*\*([^*]+\.[a-zA-Z]{1,8})\*\*/);
  if (boldFile) {
    const file = resolveFileReference(boldFile[1], knownFiles);
    if (file) { return { file, line }; }
  }

  const bareFile = text.match(/(?:^|\s)((?:[\w.-]+\/)+[\w.-]+\.[a-zA-Z]{1,8})(?::(\d+))?\b/);
  if (bareFile) {
    const file = resolveFileReference(bareFile[1], knownFiles);
    if (file) { return { file, line: bareFile[2] ? parseInt(bareFile[2], 10) : line }; }
  }
  return undefined;
}

function extractSuggestion(text: string): string | undefined {
  const match = text.match(/(?:suggest|recommend|instead|replace|change|fix|should be|could be|try)[^\n]*\n```[\w]*\n([\s\S]*?)```/i);
  return match ? match[1].trim() : undefined;
}

function cleanMarkdownMessage(section: string): string {
  let message = section.trim();
  message = message.replace(/^#{1,4}\s*\d*\.?\s*/, '');
  message = message.replace(/^\s*[-*]\s*/, '');
  return message.trim();
}

function findingsFromMarkdown(reviewText: string, diff: string): CliFinding[] {
  const knownFiles = new Set(extractDiffFiles(diff));
  const findings: CliFinding[] = [];

  for (const section of splitIntoSections(reviewText)) {
    const message = cleanMarkdownMessage(section);
    if (!message || /^i have reviewed the changes and found no significant issues\.?$/i.test(message)) {
      continue;
    }
    const fileRef = detectFileReference(section, knownFiles);
    findings.push(createFinding({
      severity: detectMarkdownSeverity(section),
      message,
      file: fileRef?.file,
      line: fileRef?.line,
      suggestion: extractSuggestion(section),
    }));
  }

  return findings;
}

export function parseFindings(reviewText: string, diff: string): CliFinding[] {
  for (const candidate of collectJsonCandidates(reviewText)) {
    const findings = findingsFromJson(candidate);
    if (findings.length > 0) {
      return dedupeFindings(findings);
    }
  }
  return dedupeFindings(findingsFromMarkdown(reviewText, diff));
}

export function dedupeFindings(findings: readonly CliFinding[]): CliFinding[] {
  const seen = new Map<string, CliFinding>();
  for (const finding of findings) {
    const existing = seen.get(finding.fingerprint);
    if (!existing || severityRank(finding.severity) < severityRank(existing.severity)) {
      seen.set(finding.fingerprint, finding);
    }
  }
  return [...seen.values()].sort((a, b) => {
    const severity = severityRank(a.severity) - severityRank(b.severity);
    if (severity !== 0) { return severity; }
    return (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0);
  });
}

export function countFindings(findings: readonly CliFinding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) { counts[finding.severity]++; }
  return counts;
}


