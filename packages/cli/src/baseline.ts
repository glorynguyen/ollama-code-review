/**
 * CI Review Gate 2.0 — finding baseline support.
 *
 * A baseline lets a team adopt a review gate without blocking on existing
 * debt. Fingerprints are stable across line shifts and small wording changes,
 * so the next run only fails on findings that were not present in the
 * committed baseline.
 */

import { createFinding, dedupeFindings, fingerprintFinding, type CliFinding, type Severity } from './findings';

export interface BaselineFinding {
  fingerprint: string;
  severity: Severity;
  file?: string;
  message: string;
}

export interface BaselineFile {
  version: 1;
  generatedAt: string;
  findings: BaselineFinding[];
}

export function createBaseline(findings: readonly CliFinding[], generatedAt: string = new Date().toISOString()): BaselineFile {
  return {
    version: 1,
    generatedAt,
    findings: findings.map(finding => ({
      fingerprint: finding.fingerprint,
      severity: finding.severity,
      file: finding.file,
      message: finding.message.slice(0, 500),
    })),
  };
}

export function parseBaseline(text: string): BaselineFile {
  const parsed = JSON.parse(text) as Partial<BaselineFile>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.findings)) {
    throw new Error('Baseline file must contain a findings array.');
  }

  const findings = parsed.findings
    .map((entry): BaselineFinding | undefined => {
      if (!entry || typeof entry !== 'object') { return undefined; }
      const record = entry as unknown as Record<string, unknown>;
      const severity = typeof record.severity === 'string' ? record.severity : 'info';
      const message = typeof record.message === 'string' ? record.message : '';
      const file = typeof record.file === 'string' ? record.file : undefined;
      const fingerprint = typeof record.fingerprint === 'string' && record.fingerprint
        ? record.fingerprint
        : fingerprintFinding({ severity: normalizeBaselineSeverity(severity), message, file });
      if (!message) { return undefined; }
      return {
        fingerprint,
        severity: normalizeBaselineSeverity(severity),
        file,
        message,
      };
    })
    .filter((entry): entry is BaselineFinding => Boolean(entry));

  return {
    version: 1,
    generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : new Date(0).toISOString(),
    findings,
  };
}

function normalizeBaselineSeverity(value: string): Severity {
  const normalized = value.toLowerCase();
  if (normalized === 'critical' || normalized === 'high' || normalized === 'medium' || normalized === 'low' || normalized === 'info') {
    return normalized;
  }
  if (normalized === 'moderate' || normalized === 'warning') { return 'medium'; }
  if (normalized === 'error' || normalized === 'major') { return 'high'; }
  if (normalized === 'minor') { return 'low'; }
  return 'info';
}

export function filterNewFindings(findings: readonly CliFinding[], baseline: BaselineFile): {
  newFindings: CliFinding[];
  knownFindings: CliFinding[];
} {
  const known = new Set(baseline.findings.map(finding => finding.fingerprint));
  const newFindings: CliFinding[] = [];
  const knownFindings: CliFinding[] = [];
  for (const finding of findings) {
    if (known.has(finding.fingerprint)) {
      knownFindings.push(finding);
    } else {
      newFindings.push(finding);
    }
  }
  return { newFindings: dedupeFindings(newFindings), knownFindings: dedupeFindings(knownFindings) };
}

/** Rehydrate findings from a baseline when a caller needs message/file context. */
export function baselineFindings(baseline: BaselineFile): CliFinding[] {
  return baseline.findings.map(entry => createFinding({
    severity: entry.severity,
    message: entry.message,
    file: entry.file,
  }));
}

