import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { createAgentHandoffFromFindings, fingerprintFinding } from '../core';

suite('Review Core Boundary Test Suite', () => {
	test('keeps core modules free of VS Code imports', () => {
		const coreDir = path.join(process.cwd(), 'src', 'core');
		for (const file of fs.readdirSync(coreDir).filter(entry => entry.endsWith('.ts'))) {
			const source = fs.readFileSync(path.join(coreDir, file), 'utf8');
			const hasVsCodeImport = /from\s+['"]vscode['"]|require\(\s*['"]vscode['"]\s*\)/.test(source);
			assert.strictEqual(hasVsCodeImport, false, file);
		}
	});

	test('runs finding identity and handoff logic without a VS Code runtime', () => {
		const finding = {
			fingerprint: fingerprintFinding({ severity: 'high' as const, message: 'SQL injection', file: 'src/db.ts' }),
			severity: 'high' as const,
			message: 'SQL injection',
			file: 'src/db.ts',
			line: 2,
		};
		const handoff = createAgentHandoffFromFindings([finding], '', {
			provider: 'ollama',
			model: 'test-model',
			profile: 'general',
		}, { autoDetectVerification: false });
		assert.strictEqual(handoff.findings[0].id, finding.fingerprint);
		assert.strictEqual(handoff.findingCounts.high, 1);
	});
});
