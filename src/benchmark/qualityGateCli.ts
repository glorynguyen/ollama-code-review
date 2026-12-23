import { qualityGateFixtures } from './qualityCases';
import { formatQualityGateReport, runQualityGate } from './qualityGate';

async function main(): Promise<void> {
	const result = await runQualityGate(
		qualityGateFixtures.map(fixture => fixture.benchmarkCase),
		'deterministic-mock',
		async benchmarkCase => {
			const fixture = qualityGateFixtures.find(item => item.benchmarkCase.id === benchmarkCase.id);
			if (!fixture) {
				throw new Error('Missing deterministic fixture for ' + benchmarkCase.id);
			}
			return fixture.mock;
		},
	);

	if (process.argv.includes('--json')) {
		process.stdout.write(JSON.stringify({
			passed: result.passed,
			thresholds: result.thresholds,
			summary: result.summary,
			failures: result.failures,
		}, null, 2) + '\n');
	} else {
		process.stdout.write(formatQualityGateReport(result));
	}
	process.exitCode = result.passed ? 0 : 1;
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
