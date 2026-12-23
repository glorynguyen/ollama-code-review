import * as fs from 'fs';
import * as path from 'path';
import type { VerificationCommandOptions } from './types';

const SCRIPT_PRIORITY = ['typecheck', 'check-types', 'lint', 'test:unit', 'test'];

export function resolveAgentHandoffVerificationCommands(options: VerificationCommandOptions): string[] {
	const configured = (options.configuredCommands ?? []).map(command => command.trim()).filter(Boolean);
	if (configured.length > 0) {
		return configured;
	}
	if (options.autoDetect === false || !options.workspaceRoot) {
		return [];
	}

	let packageJson: { scripts?: Record<string, string> };
	try {
		const parsed = JSON.parse(fs.readFileSync(path.join(options.workspaceRoot, 'package.json'), 'utf8')) as unknown;
		if (!parsed || typeof parsed !== 'object') {
			return [];
		}
		packageJson = parsed as { scripts?: Record<string, string> };
	} catch {
		return [];
	}

	const scripts = packageJson.scripts ?? {};
	const packageManager = detectPackageManager(options.workspaceRoot);
	return SCRIPT_PRIORITY
		.filter(name => typeof scripts[name] === 'string')
		.map(name => `${packageManager} run ${name}`);
}

function detectPackageManager(workspaceRoot: string): 'npm' | 'yarn' | 'pnpm' {
	if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) {
		return 'pnpm';
	}
	if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) {
		return 'yarn';
	}
	return 'npm';
}
