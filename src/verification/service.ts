import * as vscode from 'vscode';
import type { VerificationSuiteResult } from './types';
import { getVerificationConfig } from './config';
import { resolveVerificationCommands } from './resolver';
import { formatVerificationReport, runVerificationCommands } from './runner';

const EMPTY_RESULT: VerificationSuiteResult = {
	ran: false,
	passed: true,
	results: [],
	summary: 'Verification is disabled or no commands were found.',
};

/**
 * Run the configured verification commands against the workspace that owns
 * the fixed file. Commands are opt-in and only run when the user enables the
 * verification setting.
 */
export async function runVerificationForFile(
	filePath: string,
	outputChannel: vscode.OutputChannel,
): Promise<VerificationSuiteResult> {
	const config = getVerificationConfig();
	if (!config.enabled) { return EMPTY_RESULT; }

	const fileUri = vscode.Uri.file(filePath);
	const folder = vscode.workspace.getWorkspaceFolder(fileUri) ?? vscode.workspace.workspaceFolders?.[0];
	if (!folder) {
		outputChannel.appendLine('[Verification] No workspace folder found; skipping checks.');
		return { ...EMPTY_RESULT, summary: 'No workspace folder found.' };
	}

	const commands = resolveVerificationCommands({
		workspaceRoot: folder.uri.fsPath,
		configuredCommands: config.commands,
		autoDetect: config.autoDetect,
	});
	if (commands.length === 0) {
		outputChannel.appendLine('[Verification] No verification commands configured or auto-detected.');
		return { ...EMPTY_RESULT, summary: 'No verification commands configured or auto-detected.' };
	}

	outputChannel.appendLine('[Verification] Running: ' + commands.map(command => command.label).join(', '));
	const result = await runVerificationCommands(commands, {
		cwd: folder.uri.fsPath,
		timeoutMs: config.timeoutMs,
	});
	outputChannel.appendLine(formatVerificationReport(result));
	return result;
}
