import * as assert from 'assert';
import { buildFileTemplateContext, extractDiffFiles, globToRegExp, matchFileTemplates } from '../config/fileTemplates';

const diff = [
	'diff --git a/db/migrations/001.sql b/db/migrations/001.sql',
	'--- a/db/migrations/001.sql',
	'+++ b/db/migrations/001.sql',
	'@@ -1 +1,2 @@',
	'+ALTER TABLE users ADD COLUMN role text;',
	'diff --git a/src/Button.tsx b/src/Button.tsx',
	'--- a/src/Button.tsx',
	'+++ b/src/Button.tsx',
	'@@ -1 +1,2 @@',
	'+export const Button = () => <button />;',
].join('\n');

suite('F-035 File-Type Templates Test Suite', () => {
	test('extracts changed files from a diff', () => {
		assert.deepStrictEqual(extractDiffFiles(diff), ['db/migrations/001.sql', 'src/Button.tsx']);
	});

	test('glob matching supports ** and bare extensions', () => {
		assert.strictEqual(globToRegExp('**/*.sql').test('db/migrations/001.sql'), true);
		assert.strictEqual(globToRegExp('*.tsx').test('src/Button.tsx'), true);
		assert.strictEqual(globToRegExp('**/*.sql').test('src/Button.tsx'), false);
	});

	test('matches templates to files and ignores empty templates', () => {
		const matches = matchFileTemplates(extractDiffFiles(diff), [
			{ pattern: '**/*.sql', prompt: 'Review SQL migrations for rollback safety.' },
			{ pattern: '**/*.tsx', prompt: 'Review React components for accessibility.' },
			{ pattern: '**/*.rs', prompt: 'Review Rust safety.' },
			{ pattern: '**/*.sql', prompt: '   ' },
		]);
		assert.strictEqual(matches.length, 2);
		assert.deepStrictEqual(matches[0].files, ['db/migrations/001.sql']);
		assert.deepStrictEqual(matches[1].files, ['src/Button.tsx']);
	});

	test('builds a prompt section only when a template matches', () => {
		const section = buildFileTemplateContext(diff, [
			{ pattern: '**/*.sql', prompt: 'Review SQL migrations for rollback safety.' },
		]);
		assert.match(section, /File-Type Review Templates/);
		assert.match(section, /rollback safety/);
		assert.match(section, /db\/migrations\/001.sql/);
		assert.strictEqual(buildFileTemplateContext(diff, [{ pattern: '**/*.go', prompt: 'Go review' }]), '');
	});
});
