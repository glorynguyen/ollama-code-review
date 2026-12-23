import * as fs from 'fs';
import * as path from 'path';
import type { CliConfig } from './config';
import { countFindings, type CliFinding, type Severity } from './findings';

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

export interface AgentHandoff {
  schemaVersion: '1.0';
  provider: CliConfig['provider'];
  model: string;
  profile: string;
  diffSummary: string;
  findingCounts: ReturnType<typeof countFindings>;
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

interface AddedLine {
  file: string;
  line: number;
  content: string;
}

const SCRIPT_PRIORITY = ['typecheck', 'check-types', 'lint', 'test:unit', 'test'];

export function resolveHandoffVerificationCommands(options: {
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
  findings: readonly CliFinding[],
  diff: string,
  config: CliConfig,
  options: AgentHandoffOptions = {},
): AgentHandoff {
  const commands = resolveHandoffVerificationCommands({
    workspaceRoot: options.workspaceRoot,
    configuredCommands: options.verificationCommands,
    autoDetect: options.autoDetectVerification,
  });
  const addedLines = collectAddedLines(diff);

  return {
    schemaVersion: '1.0',
    provider: config.provider,
    model: config.model,
    profile: config.profile,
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
        evidence: evidenceForFinding(finding, addedLines),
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

function evidenceForFinding(finding: CliFinding, addedLines: AddedLine[]): AgentHandoffEvidence[] {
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
