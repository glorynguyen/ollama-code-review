import * as fs from 'fs';
import * as path from 'path';
import type { VerificationCommand } from './types';

interface PackageJsonLike {
	scripts?: Record<string, string>;
}

export interface ResolveVerificationOptions {
	workspaceRoot: string;
	configuredCommands?: string[];
	autoDetect?: boolean;
}

const SCRIPT_PRIORITY = ['typecheck', 'check-types', 'lint', 'test:unit', 'test'];

/**
 * Resolve the commands used to verify a fix.
 *
 * Explicit commands always win. Otherwise we only run package scripts that
 * already exist in the project, never arbitrary inferred commands. This keeps
 * the feature predictable and safe for monorepos.
 */
export function resolveVerificationCommands(options: ResolveVerificationOptions): VerificationCommand[] {
	const configured = (options.configuredCommands ?? []).map(command => command.trim()).filter(Boolean);
	if (configured.length > 0) {
		return configured.map(command => ({
			label: command,
			command,
			shell: true,
		}));
	}

	if (options.autoDetect === false) { return []; }

	const packageJsonPath = path.join(options.workspaceRoot, 'package.json');
	let packageJson: PackageJsonLike;
	try {
		packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')) as PackageJsonLike;
	} catch {
		return [];
	}

	const scripts = packageJson.scripts ?? {};
	const packageManager = detectPackageManager(options.workspaceRoot);
	const selected = SCRIPT_PRIORITY.filter(name => typeof scripts[name] === 'string');

	return selected.map(name => ({
		label: `${packageManager} run ${name}`,
		command: `${packageManager} run ${name}`,
		shell: true,
	}));
}

export function detectPackageManager(workspaceRoot: string): 'npm' | 'yarn' | 'pnpm' {
	if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) { return 'pnpm'; }
	if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) { return 'yarn'; }
	return 'npm';
}
