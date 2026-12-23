import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
	createAgentHandoff,
	resolveAgentHandoffVerificationCommands,
} from '../agentHandoff';
import { normalizeReviewResult } from '../reviewFindings';

const diff = [
	'diff --git a/src/db.ts b/src/db.ts',
	'--- a/src/db.ts',
	'+++ b/src/db.ts',
	'@@ -1,2 +1,3 @@',
	' const db = connect();',
	'+db.query("SELECT * FROM users WHERE id = " + userId);',
].join('\n');

function structuredReview(
	anchorLine = 2,
	fix: { replacement?: string; patch?: string } = { replacement: 'db.query("SELECT * FROM users WHERE id = ?", [userId]);' },
) {
	return normalizeReviewResult(JSON.stringify({
		schemaVersion: '1.0.0',
		summary: 'Security review',
		findings: [{
			id: 'finding-1',
			severity: 'critical',
			title: 'SQL injection',
			summary: 'User input is concatenated into the query.',
			confidence: 0.98,
			anchor: { file: 'src/db.ts', line: anchorLine },
			evidence: [{
				kind: 'diff',
				summary: 'Added query',
				quote: 'db.query("SELECT * FROM users WHERE id = " + userId);',
				anchor: { file: 'src/db.ts', line: anchorLine },
			}],
			fix: {
				summary: 'Use parameters',
				...fix,
			},
		}],
	}), diff);
}

suite('Agent Review Handoff Test Suite', () => {
	test('builds evidence, validated anchors, patches, and verification metadata', () => {
		const handoff = createAgentHandoff(
			structuredReview(),
			diff,
			{ provider: 'ollama', model: 'test-model', profile: 'security' },
			{ verificationCommands: ['npm run test:unit'] },
		);

		assert.strictEqual(handoff.schemaVersion, '1.0');
		assert.strictEqual(handoff.findingCounts.critical, 1);
		assert.strictEqual(handoff.findings.length, 1);
		assert.strictEqual(handoff.findings[0].anchor?.file, 'src/db.ts');
		assert.strictEqual(handoff.findings[0].anchor?.line, 2);
		assert.strictEqual(handoff.findings[0].evidence[0].content, 'db.query("SELECT * FROM users WHERE id = " + userId);');
		assert.strictEqual(handoff.findings[0].suggestedPatch?.type, 'replacement');
		assert.strictEqual(handoff.findings[0].verificationCommand, 'npm run test:unit');
		assert.deepStrictEqual(handoff.verification.commands, ['npm run test:unit']);
		assert.strictEqual(handoff.findings[0].id.length, 20);
	});

	test('omits invalid anchors from the handoff anchor field', () => {
		const handoff = createAgentHandoff(
			structuredReview(99),
			diff,
			{ provider: 'ollama', model: 'test-model', profile: 'general' },
			{ autoDetectVerification: false },
		);

		assert.strictEqual(handoff.findings[0].anchor, undefined);
		assert.strictEqual(handoff.findings[0].file, undefined);
		assert.strictEqual(handoff.findings[0].line, undefined);
	});

	test('recognizes unified diff suggestions', () => {
		const handoff = createAgentHandoff(
			structuredReview(2, { patch: 'diff --git a/src/db.ts b/src/db.ts\n@@ -1 +1,2 @@\n+await fetchData();' }),
			diff,
			{ provider: 'ollama', model: 'test-model', profile: 'general' },
			{ autoDetectVerification: false },
		);

		assert.strictEqual(handoff.findings[0].suggestedPatch?.type, 'unified-diff');
	});

	test('detects package scripts and honors explicit verification commands', () => {
		const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-agent-handoff-'));
		try {
			fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify({
				scripts: { lint: 'eslint src', test: 'node --test' },
			}));
			fs.writeFileSync(path.join(workspaceRoot, 'yarn.lock'), '');
			assert.deepStrictEqual(resolveAgentHandoffVerificationCommands({ workspaceRoot }), [
				'yarn run lint',
				'yarn run test',
			]);
			assert.deepStrictEqual(resolveAgentHandoffVerificationCommands({
				workspaceRoot,
				configuredCommands: [' npm run test:unit '],
			}), ['npm run test:unit']);
		} finally {
			fs.rmSync(workspaceRoot, { recursive: true, force: true });
		}
	});
});
