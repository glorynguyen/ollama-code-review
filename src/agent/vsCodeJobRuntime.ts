import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { AgentJobManager, AgentJobStore } from '../core/agentJobs';
import type { AgentLoopFinding, AgentLoopVerificationResult, TestFirstArtifact, TestFirstPhase } from '../core/agentLoop';
import { generateFix as generateAiFix, generateTests as generateAiTests } from '../commands/aiActions';
import { detectTestFramework, getTestFileName } from '../codeActions/testAction';
import { scanDiffForSecrets } from '../secretScanner';
import { getVerificationConfig as readVerificationConfig } from '../verification/config';
import { resolveVerificationCommands } from '../verification/resolver';
import { runVerificationCommands, type SpawnFunction } from '../verification/runner';
import type { VerificationCommand, VerificationConfig, VerificationSuiteResult } from '../verification/types';
import {
	createCandidateWorkspace,
	resolveWorkspaceFile,
	type CandidateWorkspaceOptions,
} from './candidateWorkspace';
import { createAgentJobRuntime } from './jobRuntime';
import type { VerifiedFixLoopContext, VerifiedFixLoopVerificationOptions } from './verifiedFixLoop';
import { resolveAndValidatePath } from '../utils/pathValidation';

export interface VsCodeAgentJobFix {
	sourceWorkspaceRoot: string;
	relativeFilePath: string;
	originalFileCode: string;
	originalSnippet: string;
	fixedCode: string;
	startOffset: number;
	endOffset: number;
	explanation: string;
}

export interface VsCodeAgentJobRuntimeOptions extends VerifiedFixLoopVerificationOptions {
	jobStore?: AgentJobStore;
	generateFix?: typeof generateAiFix;
	generateTests?: typeof generateAiTests;
	generateTest?: (finding: AgentLoopFinding, context: VerifiedFixLoopContext) => Promise<TestFirstArtifact | undefined>;
	runTest?: (artifact: TestFirstArtifact, phase: TestFirstPhase, context: VerifiedFixLoopContext, fix?: VsCodeAgentJobFix) => Promise<AgentLoopVerificationResult>;
	applyTest?: (artifact: TestFirstArtifact, fix: VsCodeAgentJobFix, context: VerifiedFixLoopContext) => Promise<void>;
	testFirstCommands?: VerificationCommand[];
	getLanguageId?: (filePath: string) => string | Promise<string>;
	getTestFramework?: (filePath: string, languageId: string) => string | Promise<string>;
	getVerificationConfig?: () => VerificationConfig;
	verificationEnabled?: boolean;
	postApplyVerificationEnabled?: boolean;
	candidateWorkspace?: CandidateWorkspaceOptions;
	applyEdit?: (fix: VsCodeAgentJobFix, currentCode: string) => Promise<void>;
}

interface VsCodeTestFirstArtifact extends TestFirstArtifact {
	sourceWorkspaceRoot: string;
	relativeFilePath: string;
	originalFileCode: string;
}

export function createVsCodeAgentJobRuntime(
	options: VsCodeAgentJobRuntimeOptions = {},
): AgentJobManager {
	const generate = async (
		finding: AgentLoopFinding,
		context: VerifiedFixLoopContext,
	): Promise<VsCodeAgentJobFix | undefined> => {
		if (!finding.file || finding.line === undefined) {
			throw new Error('VS Code agent jobs require finding.file and finding.line.');
		}
		const sourceWorkspaceRoot = await fs.realpath(context.candidateWorkspaceRoot);
		const sourceFilePath = await resolveWorkspaceFile(sourceWorkspaceRoot, finding.file);
		const originalFileCode = await fs.readFile(sourceFilePath, 'utf8');
		const relativeFilePath = path.relative(sourceWorkspaceRoot, sourceFilePath);
		if (!relativeFilePath || relativeFilePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativeFilePath)) {
			throw new Error('The finding file must be inside the candidate workspace.');
		}
		const { snippet: originalSnippet, startOffset, endOffset } = getLineSnippet(originalFileCode, finding.line);
		const languageId = options.getLanguageId
			? await options.getLanguageId(sourceFilePath)
			: await readLanguageId(sourceFilePath, originalFileCode);
		const retryContext = context.retry
			? ` The previous attempt ${context.retry.previousJobId} failed with status ${context.retry.previousStatus}; this is attempt ${context.retry.attempt}. Try a different fix.`
			: '';
		const testContext = context.testFirst
			? `\n\nRegression test (expected to fail before the fix and pass after):\n${context.testFirst.testCode}`
			: '';
		const issue = `${finding.message} (line ${finding.line})${retryContext}${testContext}`;
		const generated = await (options.generateFix ?? generateAiFix)(originalSnippet, issue, languageId);
		if (generated.code === originalSnippet) {
			return undefined;
		}
		if (containsHardcodedSecret(generated.code)) {
			throw new Error('Generated fix contains a hardcoded secret; regenerate the fix.');
		}
		return {
			sourceWorkspaceRoot,
			relativeFilePath,
			originalFileCode,
			originalSnippet,
			fixedCode: generated.code,
			startOffset,
			endOffset,
			explanation: generated.explanation,
		};
	};

	const verify = async (fix: VsCodeAgentJobFix): Promise<VerificationSuiteResult> => {
		const config = options.getVerificationConfig?.() ?? readVerificationConfig();
		if (!(options.verificationEnabled ?? config.enabled)) {
			return noVerificationResult('Verification is disabled.');
		}
		const commands = resolveVerificationCommands({
			workspaceRoot: fix.sourceWorkspaceRoot,
			configuredCommands: options.configuredCommands ?? config.commands,
			autoDetect: options.autoDetect ?? config.autoDetect,
		});
		if (commands.length === 0) {
			return noVerificationResult('No verification commands were configured or auto-detected.');
		}
		return runCandidateVerification(fix.sourceWorkspaceRoot, fix.relativeFilePath, fix.originalFileCode, replaceSnippet(fix, fix.originalFileCode), {
			commands,
			timeoutMs: options.timeoutMs ?? config.timeoutMs,
			candidateWorkspace: options.candidateWorkspace,
			spawnFn: options.spawnFn,
		});
	};

	const verifyApplied = async (fix: VsCodeAgentJobFix): Promise<VerificationSuiteResult> => {
		const config = options.getVerificationConfig?.() ?? readVerificationConfig();
		if (!(options.verificationEnabled ?? config.enabled)) {
			return noVerificationResult('Post-apply verification is disabled.');
		}
		const commands = resolveVerificationCommands({
			workspaceRoot: fix.sourceWorkspaceRoot,
			configuredCommands: options.configuredCommands ?? config.commands,
			autoDetect: options.autoDetect ?? config.autoDetect,
		});
		if (commands.length === 0) {
			return noVerificationResult('No verification commands were configured or auto-detected.');
		}
		return runCandidateVerification(fix.sourceWorkspaceRoot, fix.relativeFilePath, replaceSnippet(fix, fix.originalFileCode), undefined, {
			commands,
			timeoutMs: options.timeoutMs ?? config.timeoutMs,
			candidateWorkspace: options.candidateWorkspace,
			spawnFn: options.spawnFn,
			staleSourceMessage: 'Source file changed after apply; post-apply verification cancelled.',
		});
	};

	const generateTest = async (
		finding: AgentLoopFinding,
		context: VerifiedFixLoopContext,
	): Promise<TestFirstArtifact | undefined> => {
		if (options.generateTest) {
			return options.generateTest(finding, context);
		}
		if (!finding.file || finding.line === undefined) {
			throw new Error('VS Code test-first jobs require finding.file and finding.line.');
		}
		const sourceWorkspaceRoot = await fs.realpath(context.candidateWorkspaceRoot);
		const sourceFilePath = await resolveWorkspaceFile(sourceWorkspaceRoot, finding.file);
		const originalFileCode = await fs.readFile(sourceFilePath, 'utf8');
		const relativeFilePath = path.relative(sourceWorkspaceRoot, sourceFilePath);
		if (!relativeFilePath || relativeFilePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativeFilePath)) {
			throw new Error('The finding file must be inside the candidate workspace.');
		}
		const { snippet: originalSnippet } = getLineSnippet(originalFileCode, finding.line);
		const document = options.getTestFramework ? undefined : await vscode.workspace.openTextDocument(sourceFilePath);
		const languageId = options.getLanguageId
			? await options.getLanguageId(sourceFilePath)
			: document?.languageId ?? await readLanguageId(sourceFilePath, originalFileCode);
		const framework = options.getTestFramework
			? await options.getTestFramework(sourceFilePath, languageId)
			: await detectTestFramework(document!);
		const generated = await (options.generateTests ?? generateAiTests)(originalSnippet, languageId, framework);
		if (!generated.code.trim()) {
			return undefined;
		}
		if (containsHardcodedSecret(generated.code)) {
			throw new Error('Generated test contains a hardcoded secret; regenerate the test.');
		}
		const testFileName = getTestFileName(path.basename(sourceFilePath), languageId, framework);
		const filePath = path.join(path.dirname(relativeFilePath), testFileName);
		const validation = await resolveAndValidatePath(filePath, sourceWorkspaceRoot);
		if (!validation.valid) {
			throw new Error(validation.error);
		}
		if (path.resolve(validation.resolvedPath) === path.resolve(sourceFilePath)) {
			throw new Error('The regression test must not overwrite the finding source file.');
		}
		const originalCode = await readOptionalFile(validation.resolvedPath);
		return {
			filePath,
			code: generated.code,
			...(originalCode !== undefined ? { originalCode, exists: true } : { exists: false }),
			sourceWorkspaceRoot,
			relativeFilePath,
			originalFileCode,
		} as VsCodeTestFirstArtifact;
	};

	const runTest = async (
		artifact: TestFirstArtifact,
		phase: TestFirstPhase,
		context: VerifiedFixLoopContext,
		fix?: VsCodeAgentJobFix,
	): Promise<AgentLoopVerificationResult> => {
		if (options.runTest) {
			return options.runTest(artifact, phase, context, fix);
		}
		const testArtifact = artifact as VsCodeTestFirstArtifact;
		if (!testArtifact.sourceWorkspaceRoot || !testArtifact.relativeFilePath || testArtifact.originalFileCode === undefined) {
			throw new Error('Test-first runtime requires source metadata from test generation.');
		}
		if (phase === 'post_fix' && (!fix || fix.relativeFilePath !== testArtifact.relativeFilePath
			|| fix.originalFileCode !== testArtifact.originalFileCode)) {
			throw new Error('The generated fix does not match the test-first source snapshot.');
		}
		const config = options.getVerificationConfig?.() ?? readVerificationConfig();
		if (!(options.verificationEnabled ?? config.enabled)) {
			return noVerificationResult('Verification is disabled.');
		}
		const commands = options.testFirstCommands ?? resolveVerificationCommands({
			workspaceRoot: testArtifact.sourceWorkspaceRoot,
			configuredCommands: options.configuredCommands ?? config.commands,
			autoDetect: options.autoDetect ?? config.autoDetect,
		});
		if (commands.length === 0) {
			return noVerificationResult('No verification commands were configured or auto-detected.');
		}
		const sourceWorkspaceRoot = await fs.realpath(testArtifact.sourceWorkspaceRoot);
		const sourceFilePath = await resolveWorkspaceFile(sourceWorkspaceRoot, testArtifact.relativeFilePath);
		if (await fs.readFile(sourceFilePath, 'utf8') !== testArtifact.originalFileCode) {
			throw new Error('Source file changed before test-first verification; regenerate the fix.');
		}
		const candidate = await createCandidateWorkspace(sourceWorkspaceRoot, options.candidateWorkspace);
		try {
			const candidateFilePath = await resolveWorkspaceFile(candidate.root, testArtifact.relativeFilePath);
			if (await fs.readFile(candidateFilePath, 'utf8') !== testArtifact.originalFileCode) {
				throw new Error('Source file changed while staging the test-first candidate workspace.');
			}
			if (phase === 'post_fix') {
				await fs.writeFile(candidateFilePath, replaceSnippet(fix!, testArtifact.originalFileCode), 'utf8');
			}
			await stageTestFile(candidate.root, testArtifact);
			return await runVerificationCommands(commands, {
				cwd: candidate.root,
				timeoutMs: options.timeoutMs ?? config.timeoutMs,
				env: { ...process.env, PWD: candidate.root, INIT_CWD: candidate.root },
			}, options.spawnFn);
		} finally {
			await candidate.cleanup();
		}
	};

	const applyTest = async (
		artifact: TestFirstArtifact,
		fix: VsCodeAgentJobFix,
		context: VerifiedFixLoopContext,
	): Promise<void> => {
		if (options.applyTest) {
			await options.applyTest(artifact, fix, context);
			return;
		}
		const testArtifact = artifact as VsCodeTestFirstArtifact;
		if (!testArtifact.sourceWorkspaceRoot || !testArtifact.relativeFilePath || testArtifact.originalFileCode === undefined) {
			throw new Error('Test-first runtime requires source metadata from test generation.');
		}
		if (fix.relativeFilePath !== testArtifact.relativeFilePath || fix.originalFileCode !== testArtifact.originalFileCode) {
			throw new Error('The approved fix does not match the test-first source snapshot.');
		}
		const sourceWorkspaceRoot = await fs.realpath(testArtifact.sourceWorkspaceRoot);
		const validation = await resolveAndValidatePath(testArtifact.filePath, sourceWorkspaceRoot);
		if (!validation.valid) {
			throw new Error(validation.error);
		}
		if (path.resolve(validation.resolvedPath) === path.resolve(sourceWorkspaceRoot, testArtifact.relativeFilePath)) {
			throw new Error('The regression test must not overwrite the finding source file.');
		}
		const currentCode = await readOptionalFile(validation.resolvedPath);
		if (testArtifact.exists) {
			if (currentCode !== testArtifact.originalCode) {
				throw new Error('Test file changed after verification; approved test apply cancelled.');
			}
			await fs.writeFile(validation.resolvedPath, appendTestCode(testArtifact.originalCode ?? '', testArtifact.code), 'utf8');
			return;
		}
		if (currentCode !== undefined) {
			throw new Error('Test file appeared after verification; approved test apply cancelled.');
		}
		await fs.mkdir(path.dirname(validation.resolvedPath), { recursive: true });
		await fs.writeFile(validation.resolvedPath, testArtifact.code, 'utf8');
	};

	const apply = async (fix: VsCodeAgentJobFix): Promise<void> => {
		const sourceFilePath = await resolveWorkspaceFile(fix.sourceWorkspaceRoot, fix.relativeFilePath);
		const currentCode = await fs.readFile(sourceFilePath, 'utf8');
		if (currentCode !== fix.originalFileCode) {
			throw new Error('Source file changed after verification; apply cancelled.');
		}
		if (options.applyEdit) {
			await options.applyEdit(fix, currentCode);
			return;
		}
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(sourceFilePath));
		if (document.getText() !== fix.originalFileCode) {
			throw new Error('Editor content changed after verification; apply cancelled.');
		}
		const edit = new vscode.WorkspaceEdit();
		edit.replace(
			document.uri,
			new vscode.Range(document.positionAt(fix.startOffset), document.positionAt(fix.endOffset)),
			fix.fixedCode,
		);
		if (!await vscode.workspace.applyEdit(edit)) {
			throw new Error('VS Code rejected the approved workspace edit.');
		}
	};

	return createAgentJobRuntime<VsCodeAgentJobFix>({
		jobStore: options.jobStore,
		generateFix: generate,
		verifyFix: verify,
		applyFix: apply,
		generateTest,
		runTest,
		applyTest,
		...(options.postApplyVerificationEnabled ? { verifyAppliedFix: verifyApplied } : {}),
	});
}

interface CandidateVerificationOptions {
	commands: VerificationCommand[];
	timeoutMs: number;
	candidateWorkspace?: CandidateWorkspaceOptions;
	spawnFn?: SpawnFunction;
	staleSourceMessage?: string;
}

async function runCandidateVerification(
	sourceWorkspaceRoot: string,
	relativeFilePath: string,
	expectedFileCode: string,
	replacementCode: string | undefined,
	options: CandidateVerificationOptions,
): Promise<VerificationSuiteResult> {
	const sourceFilePath = await resolveWorkspaceFile(sourceWorkspaceRoot, relativeFilePath);
	if (await fs.readFile(sourceFilePath, 'utf8') !== expectedFileCode) {
		throw new Error(options.staleSourceMessage ?? 'Source file changed before verification; regenerate the fix.');
	}
	const candidate = await createCandidateWorkspace(sourceWorkspaceRoot, options.candidateWorkspace);
	try {
		const candidateFilePath = await resolveWorkspaceFile(candidate.root, relativeFilePath);
		const candidateFileCode = await fs.readFile(candidateFilePath, 'utf8');
		if (candidateFileCode !== expectedFileCode) {
			throw new Error('Source file changed while staging the candidate workspace.');
		}
		if (replacementCode !== undefined) {
			await fs.writeFile(candidateFilePath, replacementCode, 'utf8');
		}
		return await runVerificationCommands(options.commands, {
			cwd: candidate.root,
			timeoutMs: options.timeoutMs,
			env: { ...process.env, PWD: candidate.root, INIT_CWD: candidate.root },
		}, options.spawnFn);
	} finally {
		await candidate.cleanup();
	}
}

async function stageTestFile(candidateRoot: string, artifact: VsCodeTestFirstArtifact): Promise<void> {
	const validation = await resolveAndValidatePath(artifact.filePath, candidateRoot);
	if (!validation.valid) {
		throw new Error(validation.error);
	}
	if (path.resolve(validation.resolvedPath) === path.resolve(candidateRoot, artifact.relativeFilePath)) {
		throw new Error('The regression test must not overwrite the finding source file.');
	}
	const currentCode = await readOptionalFile(validation.resolvedPath);
	if (artifact.exists) {
		if (currentCode !== artifact.originalCode) {
			throw new Error('Test file changed before test-first verification; regenerate the test.');
		}
		await fs.writeFile(validation.resolvedPath, appendTestCode(artifact.originalCode ?? '', artifact.code), 'utf8');
		return;
	}
	if (currentCode !== undefined) {
		throw new Error('Test file appeared before test-first verification; regenerate the test.');
	}
	await fs.mkdir(path.dirname(validation.resolvedPath), { recursive: true });
	await fs.writeFile(validation.resolvedPath, artifact.code, 'utf8');
}

async function readOptionalFile(filePath: string): Promise<string | undefined> {
	try {
		return await fs.readFile(filePath, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		throw error;
	}
}

function appendTestCode(originalCode: string, testCode: string): string {
	if (!originalCode) {
		return testCode;
	}
	return `${originalCode}${originalCode.endsWith('\n') ? '' : '\n'}${testCode}`;
}

function containsHardcodedSecret(code: string): boolean {
	const diff = [
		'--- a/fix.ts',
		'+++ b/fix.ts',
		'@@ -1 +1 @@',
		...code.split('\n').map(line => `+${line}`),
		'',
	].join('\n');
	return scanDiffForSecrets(diff).length > 0;
}

async function readLanguageId(filePath: string, originalFileCode: string): Promise<string> {
	const document = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
	if (document.isDirty && document.getText() !== originalFileCode) {
		throw new Error('Save or revert unsaved editor changes before creating an agent job.');
	}
	return document.languageId;
}

function getLineSnippet(code: string, line: number): { snippet: string; startOffset: number; endOffset: number } {
	if (!Number.isInteger(line) || line < 1) {
		throw new Error('Finding line must be a positive integer.');
	}
	const newline = /\r\n|\n|\r/g;
	let startOffset = 0;
	for (let currentLine = 1; currentLine < line; currentLine += 1) {
		const match = newline.exec(code);
		if (!match) {
			throw new Error(`Finding line ${line} does not exist in the source file.`);
		}
		startOffset = match.index + match[0].length;
	}
	newline.lastIndex = startOffset;
	const nextNewline = newline.exec(code);
	const endOffset = nextNewline ? nextNewline.index : code.length;
	const snippet = code.slice(startOffset, endOffset);
	if (!snippet) {
		throw new Error(`Finding line ${line} is empty; select a non-empty source line.`);
	}
	return { snippet, startOffset, endOffset };
}

function replaceSnippet(fix: VsCodeAgentJobFix, fileCode: string): string {
	return fileCode.slice(0, fix.startOffset) + fix.fixedCode + fileCode.slice(fix.endOffset);
}

function noVerificationResult(summary: string): VerificationSuiteResult {
	return { ran: false, passed: true, results: [], summary };
}
