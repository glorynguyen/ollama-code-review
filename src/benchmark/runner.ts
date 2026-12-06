import type { Severity } from '../github/commentMapper';
import type { BenchmarkCase, BenchmarkReview, BenchmarkSummary } from './metrics';
import { evaluateBenchmark } from './metrics';

export type BenchmarkCaseRunner = (benchmarkCase: BenchmarkCase, model: string) => Promise<BenchmarkReview>;

export interface BenchmarkProgress {
	completed: number;
	total: number;
	caseId: string;
}

export interface BenchmarkRunResult {
	summary: BenchmarkSummary;
	reviews: Record<string, BenchmarkReview>;
}

export async function runBenchmark(
	cases: readonly BenchmarkCase[],
	model: string,
	runner: BenchmarkCaseRunner,
	onProgress?: (progress: BenchmarkProgress) => void,
): Promise<BenchmarkRunResult> {
	const reviews: Record<string, BenchmarkReview> = {};

	for (let index = 0; index < cases.length; index++) {
		const benchmarkCase = cases[index];
		try {
			reviews[benchmarkCase.id] = await runner(benchmarkCase, model);
		} catch (err) {
			reviews[benchmarkCase.id] = {
				findings: [],
				durationMs: 0,
				error: err instanceof Error ? err.message : String(err),
			};
		}
		onProgress?.({ completed: index + 1, total: cases.length, caseId: benchmarkCase.id });
	}

	return {
		summary: evaluateBenchmark(cases, reviews, model),
		reviews,
	};
}

export function loadBenchmarkCases(text: string): BenchmarkCase[] {
	const parsed = JSON.parse(text) as unknown;
	const rawCases = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object' && Array.isArray((parsed as { cases?: unknown }).cases)
			? (parsed as { cases: unknown[] }).cases
			: undefined;
	if (!rawCases) {
		throw new Error('Benchmark file must be a JSON array or an object with a cases array.');
	}

	const cases = rawCases.slice(0, 20).map((value, index) => {
		if (!value || typeof value !== 'object') {
			throw new Error('Benchmark case ' + (index + 1) + ' is not an object.');
		}
		const record = value as Record<string, unknown>;
		if (typeof record.id !== 'string' || typeof record.diff !== 'string') {
			throw new Error('Benchmark case ' + (index + 1) + ' needs string id and diff fields.');
		}
		const expected = Array.isArray(record.expected)
			? record.expected.map(item => {
				if (!item || typeof item !== 'object') {
					throw new Error('Benchmark case ' + record.id + ' has an invalid expected finding.');
				}
				const finding = item as Record<string, unknown>;
				return {
					severity: normalizeSeverity(finding.severity),
					file: typeof finding.file === 'string' ? finding.file : undefined,
					line: typeof finding.line === 'number' ? finding.line : undefined,
					keywords: Array.isArray(finding.keywords)
						? finding.keywords.filter((keyword): keyword is string => typeof keyword === 'string' && keyword.trim().length > 0)
						: [],
				};
			})
			: [];
		return {
			id: record.id,
			diff: record.diff,
			expected,
			clean: record.clean === true,
		};
	});

	if (cases.length === 0) {
		throw new Error('Benchmark file contains no cases.');
	}
	return cases;
}

function normalizeSeverity(value: unknown): Severity | undefined {
	if (value === 'critical' || value === 'high' || value === 'medium' || value === 'low' || value === 'info') {
		return value;
	}
	return undefined;
}
