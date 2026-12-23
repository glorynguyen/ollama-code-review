import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { resolveAndValidatePath } from '../utils/pathValidation';

export const DEFAULT_CANDIDATE_WORKSPACE_MAX_BYTES = 256 * 1024 * 1024;
export const DEFAULT_CANDIDATE_WORKSPACE_MAX_FILES = 10_000;

export interface CandidateWorkspaceOptions {
	maxBytes?: number;
	maxFiles?: number;
}

export interface CandidateWorkspace {
	root: string;
	cleanup(): Promise<void>;
}

interface CopyState {
	destinationRoot: string;
	maxBytes: number;
	maxFiles: number;
	bytes: number;
	files: number;
}

export async function createCandidateWorkspace(
	sourceRootPath: string,
	options: CandidateWorkspaceOptions = {},
): Promise<CandidateWorkspace> {
	const sourceRoot = await fs.realpath(sourceRootPath);
	const sourceStats = await fs.stat(sourceRoot);
	if (!sourceStats.isDirectory()) {
		throw new Error(`Candidate workspace source must be a directory: ${sourceRootPath}`);
	}
	const maxBytes = options.maxBytes ?? DEFAULT_CANDIDATE_WORKSPACE_MAX_BYTES;
	const maxFiles = options.maxFiles ?? DEFAULT_CANDIDATE_WORKSPACE_MAX_FILES;
	if (!Number.isFinite(maxBytes) || maxBytes <= 0 || !Number.isFinite(maxFiles) || maxFiles <= 0) {
		throw new Error('Candidate workspace limits must be positive numbers.');
	}
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ollama-code-review-candidate-'));
	const state: CopyState = {
		destinationRoot: path.resolve(root),
		maxBytes,
		maxFiles,
		bytes: 0,
		files: 0,
	};
	try {
		await copyDirectory(sourceRoot, root, state);
		return {
			root,
			cleanup: () => fs.rm(root, { recursive: true, force: true }),
		};
	} catch (error) {
		await fs.rm(root, { recursive: true, force: true }).catch(() => undefined);
		throw error;
	}
}

export async function resolveWorkspaceFile(workspaceRoot: string, filePath: string): Promise<string> {
	if (!filePath.trim()) {
		throw new Error('A workspace file path is required.');
	}
	const validation = await resolveAndValidatePath(filePath, workspaceRoot);
	if (!validation.valid) {
		throw new Error(validation.error);
	}
	const stats = await fs.stat(validation.resolvedPath);
	if (!stats.isFile()) {
		throw new Error(`Workspace path must be a file: ${filePath}`);
	}
	return validation.resolvedPath;
}

async function copyDirectory(source: string, destination: string, state: CopyState): Promise<void> {
	const entries = await fs.readdir(source, { withFileTypes: true });
	for (const entry of entries) {
		const sourcePath = path.join(source, entry.name);
		if (entry.name === '.git' || path.resolve(sourcePath) === state.destinationRoot) {
			continue;
		}
		const targetPath = path.join(destination, entry.name);
		const stats = await fs.lstat(sourcePath);
		if (stats.isSymbolicLink()) {
			continue;
		}
		if (stats.isDirectory()) {
			await fs.mkdir(targetPath, { recursive: true });
			await copyDirectory(sourcePath, targetPath, state);
			continue;
		}
		if (!stats.isFile()) {
			continue;
		}
		if (state.files >= state.maxFiles) {
			throw new Error(`Candidate workspace exceeds the ${state.maxFiles}-file limit.`);
		}
		if (state.bytes + stats.size > state.maxBytes) {
			throw new Error(`Candidate workspace exceeds the ${state.maxBytes}-byte limit.`);
		}
		await fs.copyFile(sourcePath, targetPath);
		await fs.chmod(targetPath, stats.mode & 0o777);
		state.bytes += stats.size;
		state.files += 1;
	}
}
