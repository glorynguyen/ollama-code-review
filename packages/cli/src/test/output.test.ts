import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createFinding } from '../findings';
import { buildConfig } from '../config';
import { formatOutput, shouldFailFindings, toGitHubAnnotations, toGitLabCodeQuality, toSarif } from '../output';

const finding = createFinding({
  severity: 'critical',
  message: 'SQL injection in query builder',
  file: 'src/db.ts',
  line: 12,
  category: 'security',
});

const config = buildConfig({ outputFormat: 'sarif', provider: 'ollama', model: 'test-model' });

test('SARIF output contains a valid result location and rule', () => {
  const sarif = toSarif([finding], config, 'git diff HEAD') as any;
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].ruleId, 'OCR-CRITICAL');
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'src/db.ts');
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine, 12);
});

test('GitHub annotations escape properties and use error level', () => {
  const annotations = toGitHubAnnotations([finding]);
  assert.match(annotations, /^::error file=src\/db.ts,line=12,title=Ollama%20critical::SQL injection/);
});

test('GitLab code quality maps severity to blocker', () => {
  const [entry] = toGitLabCodeQuality([finding]) as any[];
  assert.equal(entry.severity, 'blocker');
  assert.equal(entry.location.path, 'src/db.ts');
  assert.equal(entry.location.lines.begin, 12);
});

test('fail policy respects severity threshold', () => {
  assert.equal(shouldFailFindings([finding], 'critical'), true);
  assert.equal(shouldFailFindings([finding], 'none'), false);
});

test('formatOutput JSON includes structured findings', () => {
  const output = formatOutput({
    reviewText: 'raw review',
    findings: [finding],
    config: buildConfig({ outputFormat: 'json', provider: 'ollama', model: 'test-model' }),
    diffSummary: 'git diff HEAD',
  });
  const parsed = JSON.parse(output);
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].fingerprint, finding.fingerprint);
  assert.equal(parsed.findingCounts.critical, 1);
});
