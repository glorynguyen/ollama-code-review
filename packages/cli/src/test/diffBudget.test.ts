import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { compactDiff } from '../diffBudget';

function fileDiff(filePath: string, body: string): string {
  return [
    `diff --git a/${filePath} b/${filePath}`,
    'index 1111111..2222222 100644',
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    '@@ -1 +1,2 @@',
    '+const value = 1;',
    body,
    '',
  ].join('\n');
}

test('omits a lockfile before it can consume the budget', () => {
  const diff = `${fileDiff('yarn.lock', '+'.padEnd(8000, 'a'))}${fileDiff('src/app.ts', '+const ready = true;')}`;
  const result = compactDiff(diff, 2000);

  assert.equal(result.reviewable, true);
  assert.deepEqual(result.omittedPaths, ['yarn.lock']);
  assert.match(result.diff, /src\/app\.ts/);
  assert.doesNotMatch(result.diff, /^\+a{100}/m);
  assert.ok(result.diff.length <= 2000);
});

test('drops a later file whole instead of slicing the first hunk', () => {
  const first = fileDiff('src/first.ts', '+const first = true;');
  const second = fileDiff('src/second.ts', `+${'y'.repeat(2000)}`);
  const limit = first.length + 300;
  const result = compactDiff(`${first}${second}`, limit);

  assert.match(result.diff, /const first = true/);
  assert.doesNotMatch(result.diff, /y{50}/);
  assert.deepEqual(result.droppedPaths, ['src/second.ts']);
  assert.ok(result.diff.length <= limit);
});

test('truncates one oversized file on a line boundary', () => {
  const line = `+${'x'.repeat(100)}\n`;
  const diff = fileDiff('src/big.ts', line.repeat(50));
  const result = compactDiff(diff, 800);
  const body = result.diff.split('\n[diff budget]')[0];

  assert.deepEqual(result.truncatedPaths, ['src/big.ts']);
  assert.deepEqual(result.droppedPaths, []);
  assert.ok(result.diff.length <= 800);
  assert.match(body, /^\+x{100}$/m);
  assert.equal(body.endsWith('\n') || body.endsWith(';\n'), true);
});

test('omits binary patches and reports when nothing reviewable remains', () => {
  const diff = [
    'diff --git a/assets/logo.png b/assets/logo.png',
    'new file mode 100644',
    'index 0000000..1111111',
    'GIT binary patch',
    'literal 12',
    'abcdef',
    '',
  ].join('\n');
  const result = compactDiff(diff, 5000);

  assert.equal(result.reviewable, false);
  assert.deepEqual(result.omittedPaths, ['assets/logo.png']);
  assert.doesNotMatch(result.diff, /GIT binary patch/);
});

test('leaves a small source diff unchanged', () => {
  const diff = fileDiff('src/app.ts', '+const ready = true;');
  const result = compactDiff(diff, 50000);

  assert.equal(result.diff, diff);
  assert.deepEqual(result.omittedPaths, []);
  assert.deepEqual(result.droppedPaths, []);
});
