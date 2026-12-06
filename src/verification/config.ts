import * as vscode from 'vscode';
import type { VerificationConfig } from './types';

export function getVerificationConfig(): VerificationConfig {
	const raw = vscode.workspace
		.getConfiguration('ollama-code-review')
		.get<Partial<VerificationConfig>>('verification', {});
	return {
		enabled: raw.enabled ?? false,
		autoDetect: raw.autoDetect ?? true,
		commands: Array.isArray(raw.commands)
			? raw.commands.filter((command): command is string => typeof command === 'string' && command.trim().length > 0)
			: [],
		timeoutMs: typeof raw.timeoutMs === 'number' ? raw.timeoutMs : 120_000,
	};
}
