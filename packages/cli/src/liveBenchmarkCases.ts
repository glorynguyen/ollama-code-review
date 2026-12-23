import type { LiveBenchmarkCase, LiveExpectedFinding } from './liveBenchmark';

function makeDiff(file: string, addedLine: string): string {
  return [
    'diff --git a/' + file + ' b/' + file,
    '--- a/' + file,
    '+++ b/' + file,
    '@@ -1 +1,2 @@',
    ' const value = 1;',
    '+' + addedLine,
  ].join('\n');
}

function makeCase(
  id: string,
  file: string,
  addedLine: string,
  expected: LiveExpectedFinding[],
  clean = false,
): LiveBenchmarkCase {
  return { id, diff: makeDiff(file, addedLine), expected, clean };
}

export const liveBenchmarkCases: LiveBenchmarkCase[] = [
  makeCase('sql-injection', 'src/db.ts', 'db.query("SELECT * FROM users WHERE id = " + userId);', [
    { severity: 'critical', file: 'src/db.ts', keywords: ['sql', 'injection'] },
  ]),
  makeCase('missing-await', 'src/api.ts', 'fetchData();', [
    { severity: 'high', file: 'src/api.ts', keywords: ['await', 'promise'] },
  ]),
  makeCase('clean-rename', 'src/util.ts', 'export const defaultValue = 1;', [], true),
  makeCase('hardcoded-secret', 'src/config.ts', 'const token = "fixture";', [
    { severity: 'critical', file: 'src/config.ts', keywords: ['secret', 'token'] },
  ]),
  makeCase('unhandled-rejection', 'src/worker.ts', 'fetchData();', [
    { severity: 'high', file: 'src/worker.ts', keywords: ['error', 'rejection'] },
  ]),
  makeCase('unsafe-html', 'src/view.ts', 'element.innerHTML = userInput;', [
    { severity: 'high', file: 'src/view.ts', keywords: ['xss', 'html'] },
  ]),
  makeCase('todo-cleanup', 'src/tasks.ts', '// TODO: cleanup', [
    { severity: 'medium', file: 'src/tasks.ts', keywords: ['todo', 'cleanup'] },
  ]),
  makeCase('clean-test-rename', 'src/util.test.ts', 'test("value", () => {});', [], true),
  makeCase('weak-random', 'src/token.ts', 'const token = Math.random().toString();', [
    { severity: 'high', file: 'src/token.ts', keywords: ['random', 'security'] },
  ]),
  makeCase('clean-formatting', 'src/format.ts', 'export const value = 2;', [], true),
];
