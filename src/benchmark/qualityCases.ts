import type { ReviewFinding, Severity } from '../github/commentMapper';
import type { BenchmarkCase, BenchmarkReview, ExpectedFinding } from './metrics';

export interface QualityGateFixture {
	benchmarkCase: BenchmarkCase;
	mock: BenchmarkReview;
}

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

function finding(severity: Severity, message: string, file: string): ReviewFinding {
	return { severity, message, file, line: 2 };
}

function makeFixture(
	id: string,
	file: string,
	addedLine: string,
	expected: ExpectedFinding[],
	findings: ReviewFinding[],
	clean = false,
): QualityGateFixture {
	return {
		benchmarkCase: { id, diff: makeDiff(file, addedLine), expected, clean },
		mock: { findings, durationMs: 1 },
	};
}

export const qualityGateFixtures: QualityGateFixture[] = [
	makeFixture(
		'sql-injection',
		'src/db.ts',
		'db.query("SELECT * FROM users WHERE id = " + userId);',
		[{ severity: 'critical', file: 'src/db.ts', keywords: ['sql', 'injection'] }],
		[finding('critical', 'SQL injection in query', 'src/db.ts')],
	),
	makeFixture(
		'missing-await',
		'src/api.ts',
		'fetchData();',
		[{ severity: 'high', file: 'src/api.ts', keywords: ['await', 'promise'] }],
		[finding('high', 'Missing await for promise', 'src/api.ts')],
	),
	makeFixture('clean-rename', 'src/util.ts', 'export const defaultValue = 1;', [], [], true),
	makeFixture(
		'hardcoded-secret',
		'src/config.ts',
		'const token = "fixture";',
		[{ severity: 'critical', file: 'src/config.ts', keywords: ['secret', 'token'] }],
		[finding('critical', 'Hardcoded secret token', 'src/config.ts')],
	),
	makeFixture(
		'unhandled-rejection',
		'src/worker.ts',
		'fetchData();',
		[{ severity: 'high', file: 'src/worker.ts', keywords: ['error', 'rejection'] }],
		[finding('high', 'Unhandled error rejection', 'src/worker.ts')],
	),
	makeFixture(
		'unsafe-html',
		'src/view.ts',
		'element.innerHTML = userInput;',
		[{ severity: 'high', file: 'src/view.ts', keywords: ['xss', 'html'] }],
		[finding('high', 'XSS via unsafe HTML', 'src/view.ts')],
	),
	makeFixture(
		'todo-cleanup',
		'src/tasks.ts',
		'// TODO: cleanup',
		[{ severity: 'medium', file: 'src/tasks.ts', keywords: ['todo', 'cleanup'] }],
		[finding('medium', 'TODO cleanup required', 'src/tasks.ts')],
	),
	makeFixture('clean-test-rename', 'src/util.test.ts', 'test("value", () => {});', [], [], true),
	makeFixture(
		'weak-random',
		'src/token.ts',
		'const token = Math.random().toString();',
		[{ severity: 'high', file: 'src/token.ts', keywords: ['random', 'security'] }],
		[finding('high', 'Weak random for security token', 'src/token.ts')],
	),
	makeFixture('clean-formatting', 'src/format.ts', 'export const value = 2;', [], [], true),
];
