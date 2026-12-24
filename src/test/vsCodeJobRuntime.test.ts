import * as assert from 'assert';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ChildProcess } from 'child_process';
import { createCandidateWorkspace } from '../agent/candidateWorkspace';
import {
	createVsCodeAgentJobRuntime,
	type VsCodeAgentJobFix,
} from '../agent/vsCodeJobRuntime';
import type { AgentJobManager, AgentJobStatus } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import type { SpawnFunction } from '../verification/runner';

const originalCode = 'const value = 1;\nconst untouched = true;\n';
const fixedCode = 'const value = 2;';
const fixedFileCode = 'const value = 2;\nconst untouched = true;\n';
const finding: AgentLoopFinding = {
	id: 'finding-vscode',
	message: 'Update the value',
	file: 'src/file.ts',
	line: 1,
};

interface RuntimeHarness {
	manager: AgentJobManager;
	events: string[];
	observations: Array<{ cwd: string; code: string }>;
	issues: string[];
}

function createWorkspace(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-vscode-job-'));
	fs.mkdirSync(path.join(root, 'src'), { recursive: true });
	fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'fake' } }));
	fs.writeFileSync(path.join(root, 'src', 'file.ts'), originalCode);
	return root;
}

function readSource(root: string): string {
	return fs.readFileSync(path.join(root, 'src', 'file.ts'), 'utf8');
}

function fakeSpawn(
	exitCode: number | readonly number[],
	observations: RuntimeHarness['observations'],
	events: string[],
): SpawnFunction {
	const exitCodes = typeof exitCode === 'number' ? [exitCode] : exitCode;
	let invocation = 0;
	return ((_command: string, _args: readonly string[], options: { cwd: string }) => {
		events.push('verify');
		observations.push({
			cwd: options.cwd,
			code: fs.readFileSync(path.join(options.cwd, 'src', 'file.ts'), 'utf8'),
		});
		const currentExitCode = exitCodes[Math.min(invocation, exitCodes.length - 1)] ?? 0;
		invocation += 1;
		const child = new EventEmitter() as unknown as ChildProcess;
		(child as unknown as { stdout: EventEmitter }).stdout = new EventEmitter();
		(child as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
		child.kill = () => true;
		setImmediate(() => child.emit('close', currentExitCode));
		return child;
	}) as SpawnFunction;
}

function createHarness(
	root: string,
	exitCode: number | readonly number[] = 0,
	verificationEnabled = true,
	generatedCode = fixedCode,
	spawn?: SpawnFunction,
	postApplyVerificationEnabled = false,
): RuntimeHarness {
	const events: string[] = [];
	const observations: RuntimeHarness['observations'] = [];
	const issues: string[] = [];
	const manager = createVsCodeAgentJobRuntime({
		generateFix: async (_snippet, issue) => {
			events.push('generate');
			issues.push(issue);
			return { code: generatedCode, explanation: 'fixed' };
		},
		getLanguageId: () => 'typescript',
		getVerificationConfig: () => ({
			enabled: verificationEnabled,
			autoDetect: false,
			commands: [],
			timeoutMs: 1_000,
		}),
		configuredCommands: ['fake-check'],
		spawnFn: spawn ?? fakeSpawn(exitCode, observations, events),
		postApplyVerificationEnabled,
		applyEdit: async (fix: VsCodeAgentJobFix) => {
			events.push('apply');
			const updatedCode = fix.originalFileCode.slice(0, fix.startOffset)
				+ fix.fixedCode
				+ fix.originalFileCode.slice(fix.endOffset);
			fs.writeFileSync(path.join(root, 'src', 'file.ts'), updatedCode);
		},
	});
	return { manager, events, observations, issues };
}

async function waitForStatus(
	manager: AgentJobManager,
	id: string,
	status: AgentJobStatus,
): Promise<void> {
	const deadline = Date.now() + 2_000;
	while (Date.now() < deadline) {
		if (manager.getJob(id).status === status) {
			return;
		}
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${id} to reach ${status}; current status: ${manager.getJob(id).status}`);
}

suite('VS Code Agent Job Runtime Test Suite', () => {
	test('verifies in a disposable candidate and leaves the source unchanged until approval', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(root);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate', 'verify']);
			assert.strictEqual(observations.length, 1);
			assert.notStrictEqual(observations[0].cwd, root);
			assert.strictEqual(observations[0].code, fixedFileCode);
			assert.throws(() => fs.statSync(observations[0].cwd), /ENOENT/);
			manager.approveJob(created.id);
			await waitForStatus(manager, created.id, 'applied');
			assert.strictEqual(readSource(root), fixedFileCode);
			assert.deepStrictEqual(events, ['generate', 'verify', 'apply']);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('runs test-first red/green evidence in candidates and applies test changes only after approval', async () => {
		const root = createWorkspace();
		const testPath = path.join(root, 'src', 'file.test.ts');
		const originalTestCode = 'original test\n';
		const generatedTestCode = 'test("regression");';
		fs.writeFileSync(testPath, originalTestCode);
		const observations: Array<{ code: string; testCode?: string; cwd: string }> = [];
		const exitCodes = [1, 0, 0];
		const spawn = ((_command: string, _args: readonly string[], options: { cwd: string }) => {
			const invocation = observations.length;
			const candidateTestPath = path.join(options.cwd, 'src', 'file.test.ts');
			observations.push({
				code: fs.readFileSync(path.join(options.cwd, 'src', 'file.ts'), 'utf8'),
				testCode: fs.existsSync(candidateTestPath) ? fs.readFileSync(candidateTestPath, 'utf8') : undefined,
				cwd: options.cwd,
			});
			const child = new EventEmitter() as unknown as ChildProcess;
			(child as unknown as { stdout: EventEmitter }).stdout = new EventEmitter();
			(child as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
			child.kill = () => true;
			setImmediate(() => child.emit('close', exitCodes[invocation] ?? 0));
			return child;
		}) as SpawnFunction;
		try {
			const manager = createVsCodeAgentJobRuntime({
				generateFix: async () => ({ code: fixedCode, explanation: 'fixed' }),
				generateTests: async () => ({ code: generatedTestCode, explanation: 'regression test' }),
				getLanguageId: () => 'typescript',
				getTestFramework: () => 'jest',
				getVerificationConfig: () => ({ enabled: true, autoDetect: false, commands: [], timeoutMs: 1_000 }),
				configuredCommands: ['fake-check'],
				testFirstCommands: [{ label: 'fake-test', command: 'fake-test' }],
				spawnFn: spawn,
				applyEdit: async (fix: VsCodeAgentJobFix) => {
					const updatedCode = fix.originalFileCode.slice(0, fix.startOffset)
						+ fix.fixedCode
						+ fix.originalFileCode.slice(fix.endOffset);
					fs.writeFileSync(path.join(root, 'src', 'file.ts'), updatedCode);
				},
			});
			const created = manager.createTestFirstJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			assert.strictEqual(readSource(root), originalCode);
			assert.strictEqual(fs.readFileSync(testPath, 'utf8'), originalTestCode);
			assert.strictEqual(observations.length, 3);
			assert.strictEqual(observations[0].code, originalCode);
			assert.strictEqual(observations[1].code, fixedFileCode);
			assert.strictEqual(observations[2].code, fixedFileCode);
			assert.strictEqual(observations[0].testCode, `${originalTestCode}${generatedTestCode}`);
			assert.strictEqual(observations[2].testCode, `${originalTestCode}${generatedTestCode}`);
			for (const observation of observations) {
				assert.notStrictEqual(observation.cwd, root);
				assert.throws(() => fs.statSync(observation.cwd), /ENOENT/);
			}
			manager.approveJob(created.id);
			await waitForStatus(manager, created.id, 'applied');
			assert.strictEqual(readSource(root), fixedFileCode);
			assert.strictEqual(fs.readFileSync(testPath, 'utf8'), `${originalTestCode}${generatedTestCode}`);
			assert.strictEqual(manager.getJob(created.id).testFirst?.preFix.passed, false);
			assert.strictEqual(manager.getJob(created.id).testFirst?.postFix?.passed, true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('uses retry metadata in the generation prompt without raw verification output', async () => {
		const root = createWorkspace();
		try {
			const { manager, issues } = createHarness(root, [1, 0]);
			const original = manager.createJob({ ...finding, id: 'ci-retry' }, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, original.id, 'verification_failed');
			const retry = manager.retryJob(original.id, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, retry.id, 'approval_required');
			assert.strictEqual(issues.length, 2);
			assert.match(issues[1], /previous attempt .*failed with status verification_failed/);
			assert.match(issues[1], /attempt 2/);
			assert.strictEqual(issues[1].includes(originalCode), false);
			assert.strictEqual(issues[1].includes(fixedCode), false);
			manager.approveJob(retry.id);
			await waitForStatus(manager, retry.id, 'applied');
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('verifies the applied source again in a fresh candidate without changing the source', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(root, [0, 0], true, fixedCode, undefined, true);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			assert.strictEqual(observations.length, 1);
			manager.approveJob(created.id);
			await waitForStatus(manager, created.id, 'applied');
			assert.strictEqual(readSource(root), fixedFileCode);
			assert.deepStrictEqual(events, ['generate', 'verify', 'apply', 'verify']);
			assert.strictEqual(observations.length, 2);
			assert.notStrictEqual(observations[0].cwd, root);
			assert.notStrictEqual(observations[1].cwd, root);
			assert.notStrictEqual(observations[0].cwd, observations[1].cwd);
			assert.strictEqual(observations[0].code, fixedFileCode);
			assert.strictEqual(observations[1].code, fixedFileCode);
			assert.throws(() => fs.statSync(observations[0].cwd), /ENOENT/);
			assert.throws(() => fs.statSync(observations[1].cwd), /ENOENT/);
			assert.strictEqual(manager.getJob(created.id).postApplyVerification?.passed, true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('keeps the applied source when post-apply verification fails', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(root, [0, 1], true, fixedCode, undefined, true);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			manager.approveJob(created.id);
			await waitForStatus(manager, created.id, 'post_apply_verification_failed');
			assert.strictEqual(readSource(root), fixedFileCode);
			assert.deepStrictEqual(events, ['generate', 'verify', 'apply', 'verify']);
			assert.strictEqual(observations.length, 2);
			assert.strictEqual(observations[1].code, fixedFileCode);
			assert.notStrictEqual(observations[1].cwd, root);
			assert.throws(() => fs.statSync(observations[1].cwd), /ENOENT/);
			const job = manager.getJob(created.id);
			assert.deepStrictEqual(job.postApplyVerification?.ran, true);
			assert.deepStrictEqual(job.postApplyVerification?.passed, false);
			assert.deepStrictEqual(job.steps.at(-1), { stage: 'post_apply_verify', status: 'failed' });
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('does not apply when verification fails and cleans the candidate', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(root, 1);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'verification_failed');
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate', 'verify']);
			assert.throws(() => fs.statSync(observations[0].cwd), /ENOENT/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('does not apply when approval is denied', async () => {
		const root = createWorkspace();
		try {
			const { manager, events } = createHarness(root);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			manager.denyJob(created.id);
			await waitForStatus(manager, created.id, 'approval_denied');
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate', 'verify']);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('does not apply when a pending job is cancelled', async () => {
		const root = createWorkspace();
		try {
			const { manager, events } = createHarness(root);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			manager.cancelJob(created.id);
			await waitForStatus(manager, created.id, 'cancelled');
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate', 'verify']);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('rejects a stale source file before applying an approved fix', async () => {
		const root = createWorkspace();
		try {
			const { manager, events } = createHarness(root);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'approval_required');
			fs.writeFileSync(path.join(root, 'src', 'file.ts'), 'const value = 99;\n');
			manager.approveJob(created.id);
			await waitForStatus(manager, created.id, 'error');
			assert.match(manager.getJob(created.id).error ?? '', /changed after verification/);
			assert.strictEqual(readSource(root), 'const value = 99;\n');
			assert.deepStrictEqual(events, ['generate', 'verify']);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('does not stage or execute commands when verification is disabled', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(root, 0, false);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'verification_unavailable');
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate']);
			assert.strictEqual(observations.length, 0);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('rejects findings without a precise source line', async () => {
		const root = createWorkspace();
		try {
			const { manager, events } = createHarness(root);
			const created = manager.createJob({ ...finding, line: undefined }, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'error');
			assert.match(manager.getJob(created.id).error ?? '', /require finding.file and finding.line/);
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, []);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('rejects generated fixes containing hardcoded secrets', async () => {
		const root = createWorkspace();
		try {
			const { manager, events, observations } = createHarness(
				root,
				0,
				true,
				"const awsKey = 'AKIAIOSFODNN7EXAMPLE';",
			);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'error');
			assert.match(manager.getJob(created.id).error ?? '', /hardcoded secret/i);
			assert.strictEqual(readSource(root), originalCode);
			assert.deepStrictEqual(events, ['generate']);
			assert.strictEqual(observations.length, 0);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('cleans the candidate when verification throws unexpectedly', async () => {
		const root = createWorkspace();
		try {
			let candidateRoot: string | undefined;
			const spawn = ((_command: string, _args: readonly string[], options: { cwd: string }) => {
				candidateRoot = options.cwd;
				const child = new EventEmitter() as any;
				child.stdout = {
					on: () => {
						throw new Error('stream failed');
					},
				};
				child.stderr = new EventEmitter();
				child.kill = () => true;
				return child;
			}) as SpawnFunction;
			const { manager } = createHarness(root, 0, true, fixedCode, spawn);
			const created = manager.createJob(finding, { candidateWorkspaceRoot: root });
			await waitForStatus(manager, created.id, 'error');
			assert.match(manager.getJob(created.id).error ?? '', /stream failed/);
			assert.ok(candidateRoot);
			assert.throws(() => fs.statSync(candidateRoot!), /ENOENT/);
			assert.strictEqual(readSource(root), originalCode);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('candidate workspace skips git metadata and enforces its byte budget', async () => {
		const root = createWorkspace();
		try {
			fs.mkdirSync(path.join(root, '.git'));
			fs.writeFileSync(path.join(root, '.git', 'config'), 'private');
			const candidate = await createCandidateWorkspace(root);
			try {
				assert.strictEqual(fs.existsSync(path.join(candidate.root, 'src', 'file.ts')), true);
				assert.strictEqual(fs.existsSync(path.join(candidate.root, '.git')), false);
			} finally {
				await candidate.cleanup();
			}
			await assert.rejects(
				() => createCandidateWorkspace(root, { maxBytes: 1 }),
				/byte limit/,
			);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('candidate workspace does not follow symlinks', async () => {
		if (process.platform === 'win32') {
			return;
		}
		const root = createWorkspace();
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-vscode-outside-'));
		try {
			fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
			fs.symlinkSync(outside, path.join(root, 'linked'), 'dir');
			const candidate = await createCandidateWorkspace(root);
			try {
				assert.strictEqual(fs.existsSync(path.join(candidate.root, 'linked')), false);
			} finally {
				await candidate.cleanup();
			}
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});
});
