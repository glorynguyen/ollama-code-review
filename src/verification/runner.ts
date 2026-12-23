import { spawn, type ChildProcess } from 'child_process';
import type { VerificationCommand, VerificationCommandResult, VerificationSuiteResult } from './types';

const MAX_OUTPUT_CHARS = 20_000;
const FENCE = String.fromCharCode(96).repeat(3);

export function normalizeVerificationTimeout(timeoutMs: number | undefined): number {
	if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
		return 120_000;
	}
	return Math.max(1_000, Math.floor(timeoutMs));
}

export interface VerificationRunOptions {
	cwd: string;
	timeoutMs?: number;
	stopOnFailure?: boolean;
	env?: NodeJS.ProcessEnv;
}

export type SpawnFunction = (
	command: string,
	args: readonly string[],
	options: { cwd: string; shell: boolean; windowsHide: boolean; env: NodeJS.ProcessEnv },
) => ChildProcess;

export async function runVerificationCommands(
	commands: readonly VerificationCommand[],
	options: VerificationRunOptions,
	spawnFn: SpawnFunction = spawn as unknown as SpawnFunction,
): Promise<VerificationSuiteResult> {
	if (commands.length === 0) {
		return { ran: false, passed: true, results: [], summary: 'No verification commands configured.' };
	}

	const timeoutMs = normalizeVerificationTimeout(options.timeoutMs);
	const stopOnFailure = options.stopOnFailure ?? true;
	const results: VerificationCommandResult[] = [];

	for (const command of commands) {
		const result = await runOne(command, {
			cwd: command.cwd ?? options.cwd,
			timeoutMs,
			env: options.env ?? process.env,
		}, spawnFn);
		results.push(result);
		if (!result.passed && stopOnFailure) { break; }
	}

	const failed = results.filter(result => !result.passed).length;
	const passed = failed === 0;
	return {
		ran: true,
		passed,
		results,
		summary: passed
			? results.length + ' verification command' + (results.length === 1 ? '' : 's') + ' passed.'
			: failed + ' verification command' + (failed === 1 ? '' : 's') + ' failed.',
	};
}

function runOne(
	command: VerificationCommand,
	options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
	spawnFn: SpawnFunction,
): Promise<VerificationCommandResult> {
	return new Promise(resolve => {
		const startedAt = Date.now();
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		let settled = false;
		let timer: NodeJS.Timeout | undefined;

		const finish = (exitCode: number): void => {
			if (settled) { return; }
			settled = true;
			if (timer) { clearTimeout(timer); }
			resolve({
				command,
				passed: exitCode === 0 && !timedOut,
				exitCode,
				timedOut,
				durationMs: Date.now() - startedAt,
				stdout: clip(stdout),
				stderr: clip(stderr),
			});
		};

		let child: ChildProcess;
		try {
			child = spawnFn(command.command, command.args ?? [], {
				cwd: options.cwd,
				shell: command.shell ?? false,
				windowsHide: true,
				env: options.env,
			});
		} catch (err) {
			stderr = err instanceof Error ? err.message : String(err);
			finish(-1);
			return;
		}

		timer = setTimeout(() => {
			timedOut = true;
			child.kill();
			finish(-1);
		}, options.timeoutMs);

		child.stdout?.on('data', (chunk: Buffer | string) => {
			stdout = clip(stdout + chunk.toString());
		});
		child.stderr?.on('data', (chunk: Buffer | string) => {
			stderr = clip(stderr + chunk.toString());
		});
		child.on('error', (err: Error) => {
			stderr = clip(stderr + '\n' + err.message);
			finish(-1);
		});
		child.on('close', (code: number | null) => {
			finish(code ?? -1);
		});
	});
}

function clip(value: string): string {
	if (value.length <= MAX_OUTPUT_CHARS) { return value; }
	return value.slice(0, MAX_OUTPUT_CHARS) + '\n... (output truncated)';
}

export function formatVerificationReport(result: VerificationSuiteResult): string {
	if (!result.ran) {
		return '## Verification Report\n\n' + result.summary;
	}

	const lines: string[] = [
		'## Verification Report',
		'',
		'**Result:** ' + (result.passed ? 'PASS - ' : 'FAIL - ') + result.summary,
		'',
	];

	for (const item of result.results) {
		const icon = item.passed ? 'PASS' : 'FAIL';
		const duration = (item.durationMs / 1000).toFixed(1) + 's';
		lines.push('### ' + icon + ' ' + item.command.label + ' (' + duration + ')');
		if (item.timedOut) {
			lines.push('', 'Timed out.');
		} else if (!item.passed) {
			lines.push('', 'Exit code: ' + item.exitCode);
		}
		const output = [item.stdout, item.stderr].filter(Boolean).join('\n').trim();
		if (output) {
			lines.push('', FENCE + 'text', output, FENCE);
		}
		lines.push('');
	}

	return lines.join('\n').trim() + '\n';
}
