import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseFindings, fingerprintFinding, createFinding } from '../findings';

const diff = [
  'diff --git a/src/db.ts b/src/db.ts',
  'index 1111111..2222222 100644',
  '--- a/src/db.ts',
  '+++ b/src/db.ts',
  '@@ -1,2 +1,3 @@',
  ' const db = connect();',
  '+db.query("SELECT * FROM users WHERE id = " + userId);',
].join('\n');

test('parses markdown findings with file and line anchors', () => {
  const review = [
    '### 1. **Critical: SQL injection**',
    '',
    '`src/db.ts:2` builds a query by string concatenation.',
    '',
    'Suggestion:',
    '```ts',
    'db.query("SELECT * FROM users WHERE id = ?", [userId]);',
    '```',
  ].join('\n');

  const findings = parseFindings(review, diff);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'critical');
  assert.equal(findings[0].file, 'src/db.ts');
  assert.equal(findings[0].line, 2);
  assert.match(findings[0].suggestion ?? '', /SELECT \* FROM users/);
});

test('parses structured JSON findings before falling back to markdown', () => {
  const review = [
    'Review summary',
    '```json',
    JSON.stringify({
      findings: [{
        severity: 'high',
        title: 'Missing await',
        summary: 'The promise is not awaited, so errors are lost.',
        file: 'src/api.ts',
        line: 8,
        category: 'bugs',
      }],
    }),
    '```',
  ].join('\n');
  const reviewDiff = '+++ b/src/api.ts\n@@ -1 +8,2 @@\n+await fetchData();\n';

  const findings = parseFindings(review, reviewDiff);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'high');
  assert.equal(findings[0].file, 'src/api.ts');
  assert.equal(findings[0].line, 8);
  assert.equal(findings[0].category, 'bugs');
});

test('does not treat the phrase "high quality" as a high-severity finding', () => {
  const review = 'The overall code is high quality and well structured, with only a minor naming suggestion.';
  const findings = parseFindings(review, diff);
  assert.equal(findings.length, 1);
  assert.notEqual(findings[0].severity, 'high');
});

test('fingerprints are stable across line shifts and severity labels', () => {
  const first = createFinding({
    severity: 'high',
    message: 'Critical: SQL injection in src/db.ts:2',
    file: 'src/db.ts',
    line: 2,
  });
  const second = createFinding({
    severity: 'critical',
    message: 'SQL injection in src/db.ts:14',
    file: 'src/db.ts',
    line: 14,
  });
  assert.equal(first.fingerprint, second.fingerprint);
});

test('fingerprints differ for findings in different files', () => {
  const first = fingerprintFinding({ severity: 'high', message: 'Missing error handling', file: 'src/a.ts' });
  const second = fingerprintFinding({ severity: 'high', message: 'Missing error handling', file: 'src/b.ts' });
  assert.notEqual(first, second);
});
