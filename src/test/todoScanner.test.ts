import * as assert from 'assert';
import { renderTodoMarkdown, scanDiffForTodoMarkers, toStructuredTodoFindings } from '../todoScanner';

const diff = [
	'diff --git a/src/a.ts b/src/a.ts',
	'--- a/src/a.ts',
	'+++ b/src/a.ts',
	'@@ -1,3 +1,5 @@',
	' const a = 1;',
	'+// TODO: remove this branch',
	'+const b = 2;',
	'-// FIXME: old deleted marker',
	'+// FIXME: handle timeout',
	' const c = 3;',
].join('\n');

suite('F-036 TODO Finder Test Suite', () => {
	test('finds markers only in added lines with accurate line numbers', () => {
		const findings = scanDiffForTodoMarkers(diff);
		assert.deepStrictEqual(findings.map(finding => ({ file: finding.file, line: finding.line, marker: finding.marker })), [
			{ file: 'src/a.ts', line: 2, marker: 'TODO' },
			{ file: 'src/a.ts', line: 4, marker: 'FIXME' },
		]);
	});

	test('supports custom markers and ignores unknown words', () => {
		const customDiff = '+++ b/src/a.ts\n@@ -1 +1,2 @@\n+// NOTE: keep in sync\n+// TODO: later\n';
		const findings = scanDiffForTodoMarkers(customDiff, ['NOTE']);
		assert.strictEqual(findings.length, 1);
		assert.strictEqual(findings[0].marker, 'NOTE');
	});

	test('converts markers to structured findings', () => {
		const structured = toStructuredTodoFindings(scanDiffForTodoMarkers(diff));
		assert.strictEqual(structured.length, 2);
		assert.strictEqual(structured[0].severity, 'low');
		assert.strictEqual(structured[0].category, 'Code Hygiene');
		assert.strictEqual(structured[0].anchor?.file, 'src/a.ts');
	});

	test('renders a markdown section', () => {
		const markdown = renderTodoMarkdown(scanDiffForTodoMarkers(diff));
		assert.match(markdown, /TODO \/ FIXME Markers/);
		assert.match(markdown, /src\/a\.ts:2/);
	});
});
