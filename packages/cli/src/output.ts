/**
 * CI Review Gate 2.0 — formatters for CI systems and exit-code policy.
 *
 * Text and Markdown remain human-oriented. JSON, SARIF, GitHub annotations,
 * and GitLab Code Quality are machine-oriented and carry file/line anchors.
 */

import { CliConfig } from './config';
import { countFindings, severityRank, type CliFinding, type Severity } from './findings';
import { createAgentHandoff } from './handoff';

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function toSeverityCounts(findings: readonly CliFinding[]): SeverityCounts {
  const counts = countFindings(findings);
  return {
    critical: counts.critical,
    high: counts.high,
    medium: counts.medium,
    low: counts.low,
  };
}

/**
 * Legacy Markdown counter retained for callers that only have raw model text.
 * New code should parse findings and call {@link toSeverityCounts}.
 */
export function parseSeverityCounts(reviewText: string): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0 };
  const lines = reviewText.split('\n');
  for (const line of lines) {
    if (/\b(?:severity|priority)\s*[:\-]\s*critical\b/i.test(line) || /\b\[CRITICAL\]/i.test(line)) {
      counts.critical++;
    } else if (/\b(?:severity|priority)\s*[:\-]\s*high\b/i.test(line) || /\b\[HIGH\]/i.test(line)) {
      counts.high++;
    } else if (/\b(?:severity|priority)\s*[:\-]\s*(?:medium|moderate)\b/i.test(line) || /\b\[MEDIUM\]/i.test(line)) {
      counts.medium++;
    } else if (/\b(?:severity|priority)\s*[:\-]\s*low\b/i.test(line) || /\b\[LOW\]/i.test(line)) {
      counts.low++;
    }
  }
  return counts;
}

export function shouldFail(counts: SeverityCounts, threshold: CliConfig['failOnSeverity']): boolean {
  if (threshold === 'none') { return false; }
  switch (threshold) {
    case 'critical':
      return counts.critical > 0;
    case 'high':
      return counts.critical > 0 || counts.high > 0;
    case 'medium':
      return counts.critical > 0 || counts.high > 0 || counts.medium > 0;
    case 'low':
      return counts.critical > 0 || counts.high > 0 || counts.medium > 0 || counts.low > 0;
    default:
      return false;
  }
}

export function shouldFailFindings(findings: readonly CliFinding[], threshold: CliConfig['failOnSeverity']): boolean {
  return shouldFail(toSeverityCounts(findings), threshold);
}

export function computeScore(counts: SeverityCounts): number {
  const raw = 100 - counts.critical * 20 - counts.high * 10 - counts.medium * 5 - counts.low * 2;
  return Math.max(0, Math.min(100, raw));
}

function severityEmoji(severity: Severity): string {
  switch (severity) {
    case 'critical': return '🔴';
    case 'high': return '🟠';
    case 'medium': return '🟡';
    case 'low': return '🔵';
    default: return '⚪';
  }
}

function markdownFindings(findings: readonly CliFinding[]): string {
  if (findings.length === 0) { return 'No actionable findings.'; }
  const rows = findings.map((finding, index) => {
    const location = finding.file
      ? `${finding.file}${finding.line ? `:${finding.line}` : ''}`
      : '—';
    const message = finding.message.replace(/\n+/g, ' ').replace(/\|/g, '\\|');
    return `| ${index + 1} | ${severityEmoji(finding.severity)} ${finding.severity} | ${location} | ${message} |`;
  });
  return [
    '| # | Severity | Location | Finding |',
    '|---|----------|----------|---------|',
    ...rows,
  ].join('\n');
}

export interface FormatContext {
  reviewText: string;
  findings: readonly CliFinding[];
  config: CliConfig;
  diffSummary: string;
  diff?: string;
  workspaceRoot?: string;
  verificationCommands?: string[];
  autoDetectVerification?: boolean;
}

export function formatOutput(context: FormatContext): string {
  const { reviewText, findings, config, diffSummary } = context;
  const counts = toSeverityCounts(findings);
  const score = computeScore(counts);

  switch (config.outputFormat) {
    case 'json':
      return JSON.stringify({
        provider: config.provider,
        model: config.model,
        profile: config.profile,
        diffSummary,
        findingCounts: counts,
        findings,
        score,
        review: reviewText,
      }, null, 2);

    case 'markdown':
      return [
        '# Code Review Report',
        '',
        `**Provider:** ${config.provider} / **Model:** ${config.model} / **Profile:** ${config.profile}`,
        `**Diff:** ${diffSummary}`,
        `**Score:** ${score}/100`,
        `**Findings:** 🔴 ${counts.critical} critical  🟠 ${counts.high} high  🟡 ${counts.medium} medium  🔵 ${counts.low} low`,
        '',
        '## Findings',
        '',
        markdownFindings(findings),
        '',
        '---',
        '',
        reviewText,
      ].join('\n');

    case 'handoff':
      return JSON.stringify(createAgentHandoff(findings, context.diff ?? '', config, {
        diffSummary,
        workspaceRoot: context.workspaceRoot,
        verificationCommands: context.verificationCommands,
        autoDetectVerification: context.autoDetectVerification,
      }), null, 2);

    case 'sarif':
      return JSON.stringify(toSarif(findings, config, diffSummary), null, 2);

    case 'github':
      return toGitHubAnnotations(findings);

    case 'gitlab':
      return JSON.stringify(toGitLabCodeQuality(findings), null, 2);

    case 'text':
    default:
      return [
        '=== Ollama Code Review ===',
        `Provider: ${config.provider} | Model: ${config.model} | Profile: ${config.profile}`,
        `Score: ${score}/100`,
        `Findings: ${counts.critical} critical, ${counts.high} high, ${counts.medium} medium, ${counts.low} low`,
        '',
        markdownFindings(findings),
        '',
        reviewText,
      ].join('\n');
  }
}

function sarifLevel(severity: Severity): 'error' | 'warning' | 'note' {
  if (severity === 'critical' || severity === 'high') { return 'error'; }
  if (severity === 'medium') { return 'warning'; }
  return 'note';
}

export function toSarif(findings: readonly CliFinding[], config: CliConfig, diffSummary: string): object {
  const rules = SEVERITY_ORDER.map(severity => ({
    id: `OCR-${severity.toUpperCase()}`,
    name: `OllamaCodeReview${severity.charAt(0).toUpperCase() + severity.slice(1)}`,
    shortDescription: { text: `${severity.charAt(0).toUpperCase() + severity.slice(1)} finding` },
    defaultConfiguration: { level: sarifLevel(severity) },
  }));

  const results = findings.map(finding => {
    const region: Record<string, number> = { startLine: Math.max(1, finding.line ?? 1) };
    if (finding.endLine && finding.endLine >= (finding.line ?? 1)) {
      region.endLine = finding.endLine;
    }
    const locations = finding.file
      ? [{
          physicalLocation: {
            artifactLocation: { uri: finding.file.replace(/\\/g, '/') },
            region,
          },
        }]
      : [];
    return {
      ruleId: `OCR-${finding.severity.toUpperCase()}`,
      level: sarifLevel(finding.severity),
      message: { text: finding.message },
      locations,
      properties: {
        category: finding.category,
        confidence: finding.confidence,
        fingerprint: finding.fingerprint,
        suggestion: finding.suggestion,
      },
    };
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'Ollama Code Review',
          informationUri: 'https://github.com/glorynguyen/ollama-code-review',
          version: '1.1.0',
          rules,
        },
      },
      invocations: [{
        executionSuccessful: true,
        properties: {
          provider: config.provider,
          model: config.model,
          profile: config.profile,
          diffSummary,
        },
      }],
      results,
    }],
  };
}

function escapeGitHubProperty(value: string): string {
  return value
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C')
    .replace(/ /g, '%20');
}

function escapeGitHubMessage(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function toGitHubAnnotations(findings: readonly CliFinding[]): string {
  if (findings.length === 0) {
    return '::notice title=Ollama Code Review::No actionable findings.';
  }
  return findings.map(finding => {
    const level = finding.severity === 'critical' || finding.severity === 'high'
      ? 'error'
      : finding.severity === 'medium' ? 'warning' : 'notice';
    const properties: string[] = [];
    if (finding.file) { properties.push(`file=${escapeGitHubProperty(finding.file)}`); }
    if (finding.line) { properties.push(`line=${finding.line}`); }
    if (finding.endLine) { properties.push(`endLine=${finding.endLine}`); }
    properties.push(`title=${escapeGitHubProperty(`Ollama ${finding.severity}`)}`);
    const prefix = properties.length > 0 ? ` ${properties.join(',')}` : '';
    return `::${level}${prefix}::${escapeGitHubMessage(finding.message)}`;
  }).join('\n');
}

export function toGitLabCodeQuality(findings: readonly CliFinding[]): object[] {
  const severityMap: Record<Severity, string> = {
    critical: 'blocker',
    high: 'critical',
    medium: 'major',
    low: 'minor',
    info: 'info',
  };
  return findings.map(finding => ({
    description: finding.message,
    check_name: `ollama-code-review/${finding.category ?? finding.severity}`,
    fingerprint: finding.fingerprint,
    severity: severityMap[finding.severity],
    location: {
      path: finding.file ?? '.',
      lines: { begin: Math.max(1, finding.line ?? 1) },
    },
  }));
}
