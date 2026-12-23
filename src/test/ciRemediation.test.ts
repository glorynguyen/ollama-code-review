import * as assert from 'assert';
import type { AgentJob, AgentJobManager } from '../core/agentJobs';
import type { AgentLoopFinding } from '../core/agentLoop';
import {
	CiRemediationInputError,
	parseSarifRemediation,
} from '../core/ciRemediation';
import { createCiRemediationJobs } from '../agent/ciRemediation';

const sarif = {
	version: '2.1.0',
	runs: [{
		results: [
			{
				ruleId: 'OCR-HIGH',
				level: 'error',
				message: { text: 'SQL injection' },
				locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 2 } } }],
			},
			{
				ruleId: 'OCR-MEDIUM',
				level: 'warning',
				message: { markdown: 'Unhandled error' },
				locations: [{ physicalLocation: { artifactLocation: { uri: './src/server.ts' }, region: { startLine: 8 } } }],
			},
			{
				level: 'note',
				message: { text: 'Informational only' },
				locations: [{ physicalLocation: { artifactLocation: { uri: 'src/notes.ts' }, region: { startLine: 1 } } }],
			},
			{
				level: 'error',
				message: { text: 'Outside workspace' },
				locations: [{ physicalLocation: { artifactLocation: { uri: '../outside.ts' }, region: { startLine: 1 } } }],
			},
			{
				level: 'error',
				message: { text: 'Missing location' },
				locations: [],
			},
			{
				ruleId: 'OCR-HIGH',
				level: 'error',
				message: { text: 'SQL injection' },
				locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 2 } } }],
			},
		],
	}],
};

function managerStub(): { manager: AgentJobManager; findings: AgentLoopFinding[] } {
	const findings: AgentLoopFinding[] = [];
	const manager = {
		createJob: (finding: AgentLoopFinding): AgentJob => {
			findings.push(finding);
			return { id: `job-${findings.length}`, finding } as AgentJob;
		},
	} as unknown as AgentJobManager;
	return { manager, findings };
}

suite('CI Remediation Test Suite', () => {
	test('converts actionable SARIF results into stable agent findings', () => {
		const first = parseSarifRemediation(sarif);
		const second = parseSarifRemediation(JSON.stringify(sarif));
		assert.strictEqual(first.findings.length, 2);
		assert.deepStrictEqual(first.findings[0], {
			id: first.findings[0].id,
			message: 'SQL injection',
			file: 'src/db.ts',
			line: 2,
		});
		assert.strictEqual(first.findings[1].file, 'src/server.ts');
		assert.strictEqual(first.findings[1].line, 8);
		assert.strictEqual(first.findings[0].id, second.findings[0].id);
		assert.strictEqual(first.skipped.length, 4);
		assert.match(first.skipped[0].reason, /note/);
		assert.match(first.skipped[1].reason, /workspace-relative/);
		assert.match(first.skipped[2].reason, /startLine/);
		assert.match(first.skipped[3].reason, /Duplicate/);
	});

	test('can include notes and rejects malformed input', () => {
		const plan = parseSarifRemediation(sarif, { includeNotes: true });
		assert.strictEqual(plan.findings.length, 3);
		assert.throws(() => parseSarifRemediation('{'), CiRemediationInputError);
		assert.throws(() => parseSarifRemediation({ runs: [{}] }), CiRemediationInputError);
	});

	test('limits created jobs and reports omitted findings', () => {
		const { manager, findings } = managerStub();
		const result = createCiRemediationJobs(manager, sarif, { candidateWorkspaceRoot: '/tmp/candidate' }, { maxJobs: 1 });
		assert.strictEqual(result.jobs.length, 1);
		assert.deepStrictEqual(result.jobIds, ['job-1']);
		assert.strictEqual(findings.length, 1);
		assert.strictEqual(result.totalFindings, 2);
		assert.strictEqual(result.omittedFindings, 1);
		assert.throws(
			() => createCiRemediationJobs(manager, sarif, { candidateWorkspaceRoot: '/tmp/candidate' }, { maxJobs: 0 }),
			/maxJobs/,
		);
	});
});
