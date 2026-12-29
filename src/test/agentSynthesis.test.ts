import * as assert from 'assert';
import { synthesisStep } from '../agent/steps/synthesis';
import { markAsAICaller, type AgentContext, type DeepReview } from '../agent/types';
import type { ValidatedStructuredReviewFinding, ValidatedStructuredReviewResult } from '../reviewFindings';

const diff = [
	'diff --git a/src/a.ts b/src/a.ts',
	'--- a/src/a.ts',
	'+++ b/src/a.ts',
	'@@ -0,0 +1 @@',
	'+const value = input;',
].join('\n');

function finding(id: string): ValidatedStructuredReviewFinding {
	return {
		id,
		severity: 'high',
		title: 'Missing null check',
		summary: 'The new value is used without a null check.',
		confidence: 0.8,
		anchor: { file: 'src/a.ts', line: 1 },
		evidence: [{
			kind: 'diff',
			summary: 'The added line uses the value directly.',
			quote: 'const value = input;',
		}],
		anchorValidation: { status: 'valid', normalizedAnchor: { file: 'src/a.ts', line: 1 } },
	};
}

function review(id: string): ValidatedStructuredReviewResult {
	return {
		schemaVersion: '1.0.0',
		summary: 'Deep review found one issue.',
		findings: [finding(id)],
	};
}

function context(response: string): AgentContext {
	return {
		diff,
		extensionContext: {} as AgentContext['extensionContext'],
		outputChannel: {
			appendLine() { /* test sink */ },
		} as unknown as AgentContext['outputChannel'],
		reportProgress() { /* test sink */ },
		cancellationToken: { isCancellationRequested: false } as AgentContext['cancellationToken'],
		stepResults: new Map([
			['callAI', markAsAICaller(async () => response)],
		]),
		config: {
			enabled: true,
			maxContextFiles: 10,
			includeTests: true,
			includeTypes: true,
			selfCritique: true,
		},
	};
}

function deepReview(structured = true): DeepReview {
	return {
		reviewMarkdown: '🔴 Original deep review',
		...(structured ? { structuredReview: review('finding-deep') } : {}),
	};
}

suite('Agent Synthesis Test Suite', () => {
	test('uses structured findings parsed from the self-critique', async () => {
		const refined = JSON.stringify({
			schemaVersion: '1.0.0',
			summary: 'One issue remains.',
			findings: [{
				id: 'finding-new',
				severity: 'high',
				title: 'Missing null check',
				summary: 'The new value is used without a null check.',
				confidence: 0.8,
				anchor: { file: 'src/a.ts', line: 1 },
				evidence: [{ kind: 'diff', summary: 'The added line uses the value directly.' }],
			}],
		});

		const result = await synthesisStep.execute(deepReview(), context(refined));

		assert.strictEqual(result.finalReview, refined);
		assert.strictEqual(result.structuredFindings?.findings.length, 1);
		assert.strictEqual(result.structuredFindings?.findings[0].id, 'finding-new');
	});

	test('keeps deep-review findings when a badged critique drops its findings array', async () => {
		const refined = JSON.stringify({
			schemaVersion: '1.0.0',
			summary: '🔴 Critical: the findings array was dropped.',
			findings: [],
		});

		const result = await synthesisStep.execute(deepReview(), context(refined));

		assert.strictEqual(result.finalReview, refined);
		assert.strictEqual(result.structuredFindings?.findings[0].id, 'finding-deep');
		assert.match(result.selfCritiqueNotes ?? '', /did not parse/);
	});

	test('keeps an explicit empty critique when no severity badge remains', async () => {
		const refined = JSON.stringify({
			schemaVersion: '1.0.0',
			summary: 'I have reviewed the changes and found no significant issues.',
			findings: [],
		});

		const result = await synthesisStep.execute(deepReview(), context(refined));

		assert.strictEqual(result.structuredFindings?.findings.length, 0);
		assert.doesNotMatch(result.selfCritiqueNotes ?? '', /did not parse/);
	});

	test('uses a parsed markdown finding instead of restoring the deep review', async () => {
		const refined = [
			'1. **Missing null check**',
			'',
			'`src/a.ts:1` can crash when input is null.',
		].join('\n');

		const result = await synthesisStep.execute(deepReview(), context(refined));

		assert.strictEqual(result.structuredFindings?.findings.length, 1);
		assert.strictEqual(result.structuredFindings?.findings[0].id, 'legacy-1');
	});
});
