import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildConfig } from '../config';
import { createFinding } from '../findings';
import { createAgentHandoff, resolveHandoffVerificationCommands } from '../handoff';
import { formatOutput } from '../output';

const diff = [
  'diff --git a/src/db.ts b/src/db.ts',
  '--- a/src/db.ts',
  '+++ b/src/db.ts',
  '@@ -1,2 +1,3 @@',
  ' const db = connect();',
  '+db.query("SELECT * FROM users WHERE id = " + userId);',
].join('\n');

const finding = createFinding({
  severity: 'critical',
  message: 'SQL injection in query builder',
  file: 'src/db.ts',
  line: 2,
  suggestion: 'db.query("SELECT * FROM users WHERE id = ?", [userId]);',
});

test('agent handoff includes evidence, anchor, patch, and verification command', () => {
  const handoff = createAgentHandoff([finding], diff, buildConfig({
    outputFormat: 'handoff',
    provider: 'ollama',
    model: 'test-model',
  }), {
    diffSummary: 'fixture diff',
    verificationCommands: ['npm run test:unit'],
  });

  assert.equal(handoff.schemaVersion, '1.0');
  assert.equal(handoff.findings[0].anchor?.file, 'src/db.ts');
  assert.equal(handoff.findings[0].anchor?.line, 2);
  assert.equal(handoff.findings[0].evidence[0].content, 'db.query("SELECT * FROM users WHERE id = " + userId);');
  assert.equal(handoff.findings[0].suggestedPatch?.type, 'replacement');
  assert.equal(handoff.findings[0].verificationCommand, 'npm run test:unit');
  assert.deepEqual(handoff.verification.commands, ['npm run test:unit']);
});

test('agent handoff recognizes unified diff suggestions', () => {
  const patched = createFinding({
    severity: 'high',
    message: 'Missing await',
    file: 'src/api.ts',
    line: 2,
    suggestion: 'diff --git a/src/api.ts b/src/api.ts\n@@ -1 +1,2 @@\n+await fetchData();',
  });
  const handoff = createAgentHandoff([patched], diff, buildConfig({
    outputFormat: 'handoff',
    provider: 'ollama',
    model: 'test-model',
  }), { verificationCommands: ['npm test'] });
  assert.equal(handoff.findings[0].suggestedPatch?.type, 'unified-diff');
});

test('verification commands honor explicit values and package scripts', () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-handoff-'));
  try {
    fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify({
      scripts: { lint: 'eslint src', test: 'node --test' },
    }));
    fs.writeFileSync(path.join(workspaceRoot, 'yarn.lock'), '');
    assert.deepEqual(resolveHandoffVerificationCommands({ workspaceRoot }), [
      'yarn run lint',
      'yarn run test',
    ]);
    assert.deepEqual(resolveHandoffVerificationCommands({
      workspaceRoot,
      configuredCommands: [' npm run test:unit '],
    }), ['npm run test:unit']);
  } finally {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  }
});

test('formatOutput emits agent handoff JSON', () => {
  const output = formatOutput({
    reviewText: 'raw review',
    findings: [finding],
    config: buildConfig({ outputFormat: 'handoff', provider: 'ollama', model: 'test-model' }),
    diffSummary: 'fixture diff',
    diff,
    verificationCommands: ['npm test'],
  });
  const parsed = JSON.parse(output);
  assert.equal(parsed.schemaVersion, '1.0');
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].id, finding.fingerprint);
  assert.equal(parsed.verification.command, 'npm test');
});
