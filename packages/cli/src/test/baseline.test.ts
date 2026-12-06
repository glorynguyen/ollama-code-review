import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createFinding } from '../findings';
import { createBaseline, filterNewFindings, parseBaseline } from '../baseline';

const known = createFinding({ severity: 'high', message: 'SQL injection in query builder', file: 'src/db.ts', line: 4 });
const renamed = createFinding({ severity: 'critical', message: 'SQL injection in query builder at src/db.ts:12', file: 'src/db.ts', line: 12 });
const fresh = createFinding({ severity: 'medium', message: 'Missing timeout on outbound request', file: 'src/api.ts', line: 2 });

test('baseline round-trips and filters known fingerprints', () => {
  const baseline = createBaseline([known]);
  const parsed = parseBaseline(JSON.stringify(baseline));
  const result = filterNewFindings([renamed, fresh], parsed);
  assert.equal(result.knownFindings.length, 1);
  assert.equal(result.newFindings.length, 1);
  assert.equal(result.newFindings[0].fingerprint, fresh.fingerprint);
});

test('parseBaseline accepts a minimal legacy payload', () => {
  const parsed = parseBaseline(JSON.stringify({
    findings: [{ severity: 'high', file: 'src/db.ts', message: 'SQL injection in query builder' }],
  }));
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].fingerprint, known.fingerprint);
});

test('parseBaseline rejects malformed payloads', () => {
  assert.throws(() => parseBaseline('{"findings": "nope"}'), /findings array/);
});
