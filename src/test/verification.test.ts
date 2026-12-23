import * as assert from 'assert';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveVerificationCommands } from '../verification/resolver';
import { formatVerificationReport, normalizeVerificationTimeout, runVerificationCommands } from '../verification/runner';

suite('F-056 Verified Fix Loop Test Suite', () => {
	test('configured commands take precedence over auto-detection', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-verify-'));
		try {
			fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo test' } }));
			const commands = resolveVerificationCommands({
				workspaceRoot: dir,
				configuredCommands: ['npm run typecheck'],
			});
			assert.strictEqual(commands.length, 1);
			assert.strictEqual(commands[0].command, 'npm run typecheck');
			assert.strictEqual(commands[0].shell, true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('auto-detects typecheck, lint, and test scripts in priority order', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-verify-'));
		try {
			fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
				scripts: { test: 'echo test', lint: 'echo lint', typecheck: 'echo typecheck' },
			}));
			fs.writeFileSync(path.join(dir, 'yarn.lock'), '');
			const commands = resolveVerificationCommands({ workspaceRoot: dir });
			assert.deepStrictEqual(commands.map(command => command.command), [
				'yarn run typecheck',
				'yarn run lint',
				'yarn run test',
			]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('runs commands and reports pass/fail evidence', async () => {
		const pass = await runVerificationCommands([
			{ label: 'node pass', command: process.execPath, args: ['-e', 'process.exit(0)'], shell: false },
			{ label: 'node fail', command: process.execPath, args: ['-e', 'process.exit(3)'], shell: false },
		], { cwd: process.cwd(), timeoutMs: 5_000, stopOnFailure: false });

		assert.strictEqual(pass.ran, true);
		assert.strictEqual(pass.passed, false);
		assert.strictEqual(pass.results.length, 2);
		assert.strictEqual(pass.results[0].passed, true);
		assert.strictEqual(pass.results[1].passed, false);
		assert.strictEqual(pass.results[1].exitCode, 3);

		const report = formatVerificationReport(pass);
		assert.match(report, /Verification Report/);
		assert.match(report, /FAIL/);
		assert.match(report, /node fail/);
	});

	test('returns ran=false when there are no commands', async () => {
		const result = await runVerificationCommands([], { cwd: process.cwd() });
		assert.strictEqual(result.ran, false);
		assert.strictEqual(result.passed, true);
	});

	test('reports a synchronous spawn failure without crashing', async () => {
		const result = await runVerificationCommands(
			[{ label: 'bad', command: 'definitely-not-a-real-command', shell: false }],
			{ cwd: process.cwd(), timeoutMs: 5_000 },
			(() => { throw new Error('spawn failed'); }) as any,
		);
		assert.strictEqual(result.ran, true);
		assert.strictEqual(result.passed, false);
		assert.match(result.results[0].stderr, /spawn failed/);
	});

	test('normalizes invalid verification timeouts safely', () => {
		assert.strictEqual(normalizeVerificationTimeout(undefined), 120_000);
		assert.strictEqual(normalizeVerificationTimeout(Number.NaN), 120_000);
		assert.strictEqual(normalizeVerificationTimeout(Number.POSITIVE_INFINITY), 120_000);
		assert.strictEqual(normalizeVerificationTimeout(-1), 1_000);
		assert.strictEqual(normalizeVerificationTimeout(1_500.9), 1_500);
	});

	test('kills a verification command that exceeds its timeout', async () => {
		const child = new EventEmitter() as any;
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		let killed = false;
		child.kill = () => {
			killed = true;
			return true;
		};
		const result = await runVerificationCommands(
			[{ label: 'slow', command: 'slow', shell: false }],
			{ cwd: process.cwd(), timeoutMs: 1_000 },
			(() => child) as any,
		);
		assert.strictEqual(result.passed, false);
		assert.strictEqual(result.results[0].timedOut, true);
		assert.strictEqual(killed, true);
	});
});
