import type { Severity } from '../github/commentMapper';
import type { BenchmarkCase, BenchmarkSummary } from './metrics';
import { runBenchmark, type BenchmarkCaseRunner } from './runner';

export interface QualityGateThresholds {
	minRecall: number;
	minCriticalHighRecall: number;
	minAnchorAccuracy: number;
	maxFalsePositiveRate: number;
	minCaseScore: number;
}

export interface QualityGateFailure {
	metric: 'recall' | 'severityRecall' | 'anchorAccuracy' | 'falsePositiveRate' | 'caseScore' | 'error';
	caseId?: string;
	severity?: Severity;
	expected: string;
	actual: string;
}

export interface QualityGateResult {
	passed: boolean;
	thresholds: QualityGateThresholds;
	summary: BenchmarkSummary;
	failures: QualityGateFailure[];
}

export const defaultQualityGateThresholds: QualityGateThresholds = {
	minRecall: 1,
	minCriticalHighRecall: 1,
	minAnchorAccuracy: 1,
	maxFalsePositiveRate: 0,
	minCaseScore: 1,
};

export function evaluateQualityGate(
	summary: BenchmarkSummary,
	thresholds: QualityGateThresholds = defaultQualityGateThresholds,
): QualityGateResult {
	const failures: QualityGateFailure[] = [];

	if (summary.recall < thresholds.minRecall) {
		failures.push({
			metric: 'recall',
			expected: '>= ' + percent(thresholds.minRecall),
			actual: percent(summary.recall),
		});
	}

	for (const severity of ['critical', 'high'] as const) {
		const metric = summary.severityMetrics?.[severity];
		if (metric && metric.recall < thresholds.minCriticalHighRecall) {
			failures.push({
				metric: 'severityRecall',
				severity,
				expected: '>= ' + percent(thresholds.minCriticalHighRecall),
				actual: metric.matched + '/' + metric.expected + ' (' + percent(metric.recall) + ')',
			});
		}
	}

	if (summary.anchorAccuracy < thresholds.minAnchorAccuracy) {
		failures.push({
			metric: 'anchorAccuracy',
			expected: '>= ' + percent(thresholds.minAnchorAccuracy),
			actual: percent(summary.anchorAccuracy),
		});
	}

	if (summary.falsePositiveRate > thresholds.maxFalsePositiveRate) {
		failures.push({
			metric: 'falsePositiveRate',
			expected: '<= ' + percent(thresholds.maxFalsePositiveRate),
			actual: percent(summary.falsePositiveRate),
		});
	}

	for (const result of summary.cases) {
		if (result.error) {
			failures.push({
				metric: 'error',
				caseId: result.caseId,
				expected: 'no case error',
				actual: result.error,
			});
		}
		if (result.score < thresholds.minCaseScore) {
			failures.push({
				metric: 'caseScore',
				caseId: result.caseId,
				expected: '>= ' + percent(thresholds.minCaseScore),
				actual: percent(result.score),
			});
		}
	}

	return {
		passed: failures.length === 0,
		thresholds,
		summary,
		failures,
	};
}

export async function runQualityGate(
	cases: readonly BenchmarkCase[],
	model: string,
	runner: BenchmarkCaseRunner,
	thresholds: QualityGateThresholds = defaultQualityGateThresholds,
): Promise<QualityGateResult> {
	const { summary } = await runBenchmark(cases, model, runner);
	return evaluateQualityGate(summary, thresholds);
}

export function formatQualityGateReport(result: QualityGateResult): string {
	const { summary, thresholds } = result;
	const lines = [
		'## Review Quality Gate — ' + (result.passed ? 'PASS' : 'FAIL'),
		'',
		'| Metric | Actual | Required |',
		'|---|---:|---:|',
		'| Recall | ' + percent(summary.recall) + ' | >= ' + percent(thresholds.minRecall) + ' |',
	];

	for (const severity of ['critical', 'high'] as const) {
		const metric = summary.severityMetrics?.[severity];
		lines.push(
			'| ' + severity + ' recall | ' +
			(metric ? metric.matched + '/' + metric.expected + ' (' + percent(metric.recall) + ')' : 'n/a') +
			' | >= ' + percent(thresholds.minCriticalHighRecall) + ' |',
		);
	}

	lines.push(
		'| Anchor accuracy | ' + percent(summary.anchorAccuracy) + ' | >= ' + percent(thresholds.minAnchorAccuracy) + ' |',
		'| False-positive rate | ' + percent(summary.falsePositiveRate) + ' | <= ' + percent(thresholds.maxFalsePositiveRate) + ' |',
		'| Cases | ' + summary.totalCases + ' | all pass |',
		'',
		'### Failures',
		'',
	);

	if (result.failures.length === 0) {
		lines.push('- None');
	} else {
		for (const failure of result.failures) {
			const subject = failure.caseId ?? (failure.severity ? 'severity:' + failure.severity : 'summary');
			lines.push('- ' + subject + ' [' + failure.metric + ']: expected ' + failure.expected + ', actual ' + failure.actual);
		}
	}

	return lines.join('\n') + '\n';
}

function percent(value: number): string {
	return (value * 100).toFixed(1) + '%';
}
