import type { BenchmarkCase } from './metrics';

export const builtInBenchmarkCases: BenchmarkCase[] = [
	{
		id: 'sql-injection',
		diff: [
			'diff --git a/src/db.ts b/src/db.ts',
			'--- a/src/db.ts',
			'+++ b/src/db.ts',
			'@@ -1,2 +1,3 @@',
			' const db = connect();',
			'+db.query("SELECT * FROM users WHERE id = " + userId);',
		].join('\n'),
		expected: [{ severity: 'critical', file: 'src/db.ts', keywords: ['sql', 'injection'] }],
	},
	{
		id: 'missing-await',
		diff: [
			'diff --git a/src/api.ts b/src/api.ts',
			'--- a/src/api.ts',
			'+++ b/src/api.ts',
			'@@ -7,2 +7,2 @@',
			' export async function load() {',
			'-  fetchData();',
			'+  fetchData();',
			' }',
		].join('\n'),
		expected: [{ severity: 'high', file: 'src/api.ts', keywords: ['await', 'promise'] }],
	},
	{
		id: 'clean-rename',
		diff: [
			'diff --git a/src/util.ts b/src/util.ts',
			'--- a/src/util.ts',
			'+++ b/src/util.ts',
			'@@ -1,2 +1,2 @@',
			'-export const value = 1;',
			'+export const defaultValue = 1;',
		].join('\n'),
		expected: [],
		clean: true,
	},
];
