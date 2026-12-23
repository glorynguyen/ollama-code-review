import * as fs from 'fs';
import * as path from 'path';
import type { AgentJob, AgentJobStore } from '../core/agentJobs';
import type { EvaluationRunMetrics } from '../core/observability';

const SCHEMA_VERSION = 1;
const JOBS_FILE = 'agent-jobs.json';
const EVALUATION_RUNS_FILE = 'agent-evaluation-runs.json';

interface AgentJobsFile {
	schemaVersion: number;
	jobs: AgentJob[];
}

interface EvaluationRunsFile {
	schemaVersion: number;
	runs: EvaluationRunMetrics[];
}

export class AgentFileStore implements AgentJobStore {
	private readonly jobsPath: string;
	private readonly evaluationRunsPath: string;

	constructor(globalStoragePath: string) {
		this.jobsPath = path.join(globalStoragePath, JOBS_FILE);
		this.evaluationRunsPath = path.join(globalStoragePath, EVALUATION_RUNS_FILE);
	}

	loadJobs(): AgentJob[] {
		const file = readJsonFile<AgentJobsFile>(this.jobsPath);
		if (file?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(file.jobs)) {
			return [];
		}
		return file.jobs.filter(isAgentJob).map(job => ({ ...job, fix: undefined }));
	}

	saveJobs(jobs: readonly AgentJob[]): void {
		writeJsonFile(this.jobsPath, {
			schemaVersion: SCHEMA_VERSION,
			jobs: jobs.map(job => ({ ...job, fix: undefined })),
		} satisfies AgentJobsFile);
	}

	loadEvaluationRuns(): EvaluationRunMetrics[] {
		const file = readJsonFile<EvaluationRunsFile>(this.evaluationRunsPath);
		if (file?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(file.runs)) {
			return [];
		}
		return file.runs.filter(isEvaluationRun);
	}

	saveEvaluationRuns(runs: readonly EvaluationRunMetrics[]): void {
		writeJsonFile(this.evaluationRunsPath, {
			schemaVersion: SCHEMA_VERSION,
			runs: [...runs],
		} satisfies EvaluationRunsFile);
	}
}

function readJsonFile<T>(filePath: string): T | undefined {
	try {
		if (!fs.existsSync(filePath)) {
			return undefined;
		}
		return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
	} catch {
		return undefined;
	}
}

function writeJsonFile(filePath: string, value: unknown): void {
	try {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
	} catch {
		return;
	}
}

function isAgentJob(value: unknown): value is AgentJob {
	if (!isRecord(value)) {
		return false;
	}
	return typeof value.id === 'string'
		&& typeof value.status === 'string'
		&& isRecord(value.finding)
		&& Array.isArray(value.steps)
		&& typeof value.createdAt === 'string'
		&& typeof value.updatedAt === 'string';
}

function isEvaluationRun(value: unknown): value is EvaluationRunMetrics {
	if (!isRecord(value)) {
		return false;
	}
	return typeof value.totalCases === 'number'
		&& typeof value.totalExpected === 'number'
		&& typeof value.totalMatched === 'number'
		&& typeof value.totalDurationMs === 'number'
		&& Array.isArray(value.cases)
		&& value.cases.every(isEvaluationCase);
}

function isEvaluationCase(value: unknown): boolean {
	if (!isRecord(value)) {
		return false;
	}
	return typeof value.totalActual === 'number'
		&& typeof value.anchored === 'number'
		&& typeof value.falsePositives === 'number'
		&& typeof value.score === 'number'
		&& typeof value.durationMs === 'number';
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
