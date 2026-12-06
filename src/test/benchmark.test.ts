import * as assert from 'assert';
import { evaluateBenchmark, formatBenchmarkReport, loadBenchmarkCases, runBenchmark, type BenchmarkCase } from '../benchmark';

const cases: BenchmarkCase[] = [
	{
		id: 'sql',
		diff: '+++ b/src/db.ts\n+db.query(sql);\n',
		expected: [{ file: 'src/db.ts', keywords: ['sql', 'injection'] }],
	},
	{
		id: 'clean',
		diff: '+++ b/src/util.ts\n+const value = 1;\n',
		expected: [],
		clean: true,
	},
];

suite('F-059 Review Quality Lab Test Suite', () => {
	test('computes recall, false positives, and anchor accuracy', () => {
		const summary = evaluateBenchmark(cases, {
			sql: {
				findings: [
					{ severity: 'critical', message: 'SQL injection in query builder', file: 'src/db.ts', line: 2 },
					{ severity: 'low', message: 'Style issue', file: 'src/db.ts', line: 3 },
				],
				durationMs: 1000,
			},
			clean: { findings: [], durationMs: 500 },
		}, 'test-model');

		assert.strictEqual(summary.totalExpected, 1);
		assert.strictEqual(summary.totalMatched, 1);
		assert.strictEqual(summary.recall, 1);
		assert.strictEqual(summary.falsePositiveRate, 0.5);
		assert.strictEqual(summary.anchorAccuracy, 1);
		assert.strictEqual(summary.averageScore, 1);
	});

	test('clean cases penalize any finding', () => {
		const summary = evaluateBenchmark([cases[1]], {
			clean: { findings: [{ severity: 'low', message: 'nit', file: 'src/util.ts', line: 1 }] },
		});
		assert.strictEqual(summary.averageScore, 0);
		assert.strictEqual(summary.falsePositiveRate, 1);
	});

	test('runBenchmark records errors without aborting remaining cases', async () => {
		const progress: number[] = [];
		const result = await runBenchmark(cases, 'fake', async benchmarkCase => {
			if (benchmarkCase.id === 'sql') { throw new Error('provider down'); }
			return { findings: [], durationMs: 10 };
		}, info => progress.push(info.completed));
		assert.strictEqual(result.summary.totalCases, 2);
		assert.match(result.reviews.sql.error ?? '', /provider down/);
		assert.deepStrictEqual(progress, [1, 2]);
	});

	test('loadBenchmarkCases validates and caps input', () => {
		const loaded = loadBenchmarkCases(JSON.stringify({
			cases: [{ id: 'one', diff: '+++ b/a.ts', expected: [{ keywords: ['bug'] }] }],
		}));
		assert.strictEqual(loaded.length, 1);
		assert.deepStrictEqual(loaded[0].expected[0].keywords, ['bug']);
		assert.throws(() => loadBenchmarkCases('{"not":"cases"}'), /cases array/);
	});

	test('formats a readable benchmark report', () => {
		const summary = evaluateBenchmark(cases, {
			sql: { findings: [{ severity: 'critical', message: 'SQL injection', file: 'src/db.ts', line: 1 }] },
			clean: { findings: [] },
		}, 'model-x');
		const report = formatBenchmarkReport(summary);
		assert.match(report, /model-x/);
		assert.match(report, /Recall/);
		assert.match(report, /sql/);
	});
});
