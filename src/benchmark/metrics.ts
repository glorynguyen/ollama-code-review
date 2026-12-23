/**
 * Review Quality Lab — deterministic metrics for model/prompt benchmarks.
 */

import type { ReviewFinding, Severity } from '../github/commentMapper';

export interface ExpectedFinding {
	severity?: Severity;
	file?: string;
	line?: number;
	keywords: string[];
}

export interface SeverityBenchmarkMetric {
	expected: number;
	matched: number;
	recall: number;
}

export type SeverityBenchmarkMetrics = Partial<Record<Severity, SeverityBenchmarkMetric>>;

export interface BenchmarkCase {
	id: string;
	diff: string;
	expected: ExpectedFinding[];
	clean?: boolean;
}

export interface BenchmarkReview {
	findings: ReviewFinding[];
	durationMs?: number;
	error?: string;
}

export interface BenchmarkCaseResult {
	caseId: string;
	expected: number;
	matched: number;
	falsePositives: number;
	anchored: number;
	totalActual: number;
	score: number;
	durationMs: number;
	error?: string;
}

export interface BenchmarkSummary {
	model?: string;
	totalCases: number;
	totalExpected: number;
	totalMatched: number;
	recall: number;
	falsePositiveRate: number;
	anchorAccuracy: number;
	averageScore: number;
	totalDurationMs: number;
	severityMetrics?: SeverityBenchmarkMetrics;
	cases: BenchmarkCaseResult[];
}

export function evaluateBenchmark(
	cases: readonly BenchmarkCase[],
	reviews: Record<string, BenchmarkReview>,
	model?: string,
): BenchmarkSummary {
	const results: BenchmarkCaseResult[] = [];
	const expectedBySeverity: Partial<Record<Severity, number>> = {};
	const matchedBySeverity: Partial<Record<Severity, number>> = {};
	let totalExpected = 0;
	let totalMatched = 0;
	let totalFalsePositives = 0;
	let totalActual = 0;
	let totalAnchored = 0;

	for (const benchmarkCase of cases) {
		const review = reviews[benchmarkCase.id] ?? { findings: [] };
		const actual = review.findings;
		const used = new Set<number>();
		let matched = 0;

		for (const expected of benchmarkCase.expected) {
			if (expected.severity) {
				expectedBySeverity[expected.severity] = (expectedBySeverity[expected.severity] ?? 0) + 1;
			}
			const index = actual.findIndex((finding, actualIndex) => {
				if (used.has(actualIndex)) { return false; }
				if (expected.severity && finding.severity !== expected.severity) { return false; }
				if (expected.file && normalizePath(finding.file) !== normalizePath(expected.file)) { return false; }
				if (expected.line !== undefined && finding.line !== expected.line) { return false; }
				const message = finding.message.toLowerCase();
				if (expected.keywords.length > 0 && !expected.keywords.some(keyword => message.includes(keyword.toLowerCase()))) {
					return false;
				}
				return true;
			});
			if (index >= 0) {
				used.add(index);
				matched++;
				if (expected.severity) {
					matchedBySeverity[expected.severity] = (matchedBySeverity[expected.severity] ?? 0) + 1;
				}
			}
		}

		const falsePositives = actual.length - used.size;
		const anchored = actual.filter(finding => Boolean(finding.file && finding.line)).length;
		const score = benchmarkCase.expected.length === 0
			? (actual.length === 0 ? 1 : 0)
			: matched / benchmarkCase.expected.length;

		results.push({
			caseId: benchmarkCase.id,
			expected: benchmarkCase.expected.length,
			matched,
			falsePositives,
			anchored,
			totalActual: actual.length,
			score,
			durationMs: review.durationMs ?? 0,
			error: review.error,
		});

		totalExpected += benchmarkCase.expected.length;
		totalMatched += matched;
		totalFalsePositives += falsePositives;
		totalActual += actual.length;
		totalAnchored += anchored;
	}

	const totalDurationMs = results.reduce((sum, result) => sum + result.durationMs, 0);
	const severityMetrics: SeverityBenchmarkMetrics = {};
	for (const severity of ['critical', 'high', 'medium', 'low', 'info'] as const) {
		const expected = expectedBySeverity[severity] ?? 0;
		if (expected === 0) { continue; }
		const matched = matchedBySeverity[severity] ?? 0;
		severityMetrics[severity] = { expected, matched, recall: matched / expected };
	}
	return {
		model,
		totalCases: cases.length,
		totalExpected,
		totalMatched,
		recall: totalExpected === 0 ? 1 : totalMatched / totalExpected,
		falsePositiveRate: totalActual === 0 ? 0 : totalFalsePositives / totalActual,
		anchorAccuracy: totalActual === 0 ? 1 : totalAnchored / totalActual,
		averageScore: results.length === 0 ? 0 : results.reduce((sum, result) => sum + result.score, 0) / results.length,
		totalDurationMs,
		severityMetrics,
		cases: results,
	};
}

function normalizePath(value: string | undefined): string {
	return (value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

function percent(value: number): string {
	return (value * 100).toFixed(1) + '%';
}

export function formatBenchmarkReport(summary: BenchmarkSummary): string {
	const lines = [
		'## ' + (summary.model ?? 'Benchmark') + ' — Review Quality',
		'',
		'| Metric | Value |',
		'|---|---|',
		'| Cases | ' + summary.totalCases + ' |',
		'| Recall (expected findings found) | ' + percent(summary.recall) + ' |',
		'| False-positive rate | ' + percent(summary.falsePositiveRate) + ' |',
		'| Anchor accuracy | ' + percent(summary.anchorAccuracy) + ' |',
		'| Average case score | ' + percent(summary.averageScore) + ' |',
		'| Total duration | ' + (summary.totalDurationMs / 1000).toFixed(1) + 's |',
		'',
		'### Cases',
		'',
		'| Case | Expected | Matched | False positives | Anchor accuracy | Score |',
		'|---|---:|---:|---:|---:|---:|',
	];
	for (const result of summary.cases) {
		const anchor = result.totalActual === 0 ? 1 : result.anchored / result.totalActual;
		lines.push('| ' + result.caseId + ' | ' + result.expected + ' | ' + result.matched + ' | ' + result.falsePositives + ' | ' + percent(anchor) + ' | ' + percent(result.score) + ' |');
		if (result.error) {
			lines.push('|  |  |  |  |  | error: ' + result.error.replace(/\|/g, '\\|') + ' |');
		}
	}
	return lines.join('\n') + '\n';
}
