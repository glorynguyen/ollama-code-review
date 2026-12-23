import * as assert from 'assert';
import {
	evaluateBenchmark,
	evaluateQualityGate,
	formatBenchmarkReport,
	formatQualityGateReport,
	loadBenchmarkCases,
	runBenchmark,
	runQualityGate,
	qualityGateFixtures,
	type BenchmarkCase,
} from '../benchmark';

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

	test('matches expected severity and line when provided', () => {
		const benchmarkCases: BenchmarkCase[] = [
			{
				id: 'severity',
				diff: '',
				expected: [{ severity: 'high', file: 'src/a.ts', line: 4, keywords: ['bug'] }],
			},
			{
				id: 'line',
				diff: '',
				expected: [{ severity: 'high', file: 'src/a.ts', line: 4, keywords: ['bug'] }],
			},
		];
		const summary = evaluateBenchmark(benchmarkCases, {
			severity: { findings: [{ severity: 'medium', message: 'bug', file: 'src/a.ts', line: 4 }] },
			line: { findings: [{ severity: 'high', message: 'bug', file: 'src/a.ts', line: 5 }] },
		});
		assert.strictEqual(summary.recall, 0);
		assert.strictEqual(summary.severityMetrics?.high?.expected, 2);
		assert.strictEqual(summary.severityMetrics?.high?.matched, 0);
	});

	test('quality gate passes deterministic fixtures', async () => {
		const result = await runQualityGate(
			qualityGateFixtures.map(fixture => fixture.benchmarkCase),
			'mock',
			async benchmarkCase => {
				const fixture = qualityGateFixtures.find(item => item.benchmarkCase.id === benchmarkCase.id);
				if (!fixture) { throw new Error('Missing fixture'); }
				return fixture.mock;
			},
		);
		assert.strictEqual(result.passed, true);
		assert.strictEqual(result.summary.totalCases, 10);
		assert.match(formatQualityGateReport(result), /PASS/);
	});

	test('quality gate rejects critical severity regressions', async () => {
		const result = await runQualityGate(
			qualityGateFixtures.map(fixture => fixture.benchmarkCase),
			'mock',
			async () => ({ findings: [] }),
		);
		assert.strictEqual(result.passed, false);
		assert.ok(result.failures.some(failure => failure.metric === 'severityRecall' && failure.severity === 'critical'));
		assert.match(formatQualityGateReport(result), /FAIL/);
	});

	test('quality gate rejects missing anchors', () => {
		const fixture = qualityGateFixtures[0];
		const summary = evaluateBenchmark([fixture.benchmarkCase], {
			[fixture.benchmarkCase.id]: {
				findings: [{ severity: 'critical', message: 'SQL injection', file: 'src/db.ts' }],
			},
		});
		const result = evaluateQualityGate(summary);
		assert.strictEqual(result.passed, false);
		assert.ok(result.failures.some(failure => failure.metric === 'anchorAccuracy'));
	});
});
