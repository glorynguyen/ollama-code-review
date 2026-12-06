export interface VerificationCommand {
	label: string;
	command: string;
	args?: string[];
	/** When true, the command is a shell command line (user-configured). */
	shell?: boolean;
	cwd?: string;
}

export interface VerificationCommandResult {
	command: VerificationCommand;
	passed: boolean;
	exitCode: number;
	timedOut: boolean;
	durationMs: number;
	stdout: string;
	stderr: string;
}

export interface VerificationSuiteResult {
	ran: boolean;
	passed: boolean;
	results: VerificationCommandResult[];
	summary: string;
}

export interface VerificationConfig {
	enabled: boolean;
	autoDetect: boolean;
	commands: string[];
	timeoutMs: number;
}
