/**
 * F-007: Agentic Multi-Step Reviews — Step 5: Synthesis
 *
 * Combines the deep review with pattern analysis to produce a final, refined
 * review. Optionally runs a self-critique pass where the model evaluates
 * its own findings and removes false positives.
 */

import * as vscode from 'vscode';
import type { AgentStep, AgentContext, DeepReview, SynthesisResult, DiffAnalysis } from '../types';
import { isAICallerFn, isDiffAnalysis } from '../types';
import { filterReviewNoise, normalizeReviewResult, type ValidatedStructuredReviewResult } from '../../reviewFindings';

const SEVERITY_BADGE = /[🔴🟠🟡🟢]/;

/**
 * Self-critique asks for free-form markdown, so a structured payload can come
 * back with the findings array dropped while severity badges remain in the
 * summary. Keep the deep-review findings in that case. An explicit empty
 * result without badges still wins, and any parsed findings replace the
 * previous set so false positives can be removed.
 */
function selectSynthesisStructuredFindings(
	parsed: ValidatedStructuredReviewResult,
	fallback: ValidatedStructuredReviewResult | undefined,
	refinedReview: string,
): ValidatedStructuredReviewResult {
	const keptDeepReviewFindings =
		parsed.findings.length === 0 &&
		SEVERITY_BADGE.test(refinedReview) &&
		(fallback?.findings.length ?? 0) > 0;
	return keptDeepReviewFindings && fallback ? fallback : parsed;
}

function applyReviewNoiseFilter(result: ValidatedStructuredReviewResult, ctx: AgentContext): ValidatedStructuredReviewResult {
	const config = vscode.workspace.getConfiguration('ollama-code-review');
	const filterResult = filterReviewNoise(result, {
		suppressBuildVerifiableFindings: config.get<boolean>('reviewNoiseFilter.suppressBuildVerifiableFindings', true),
		minConfidenceToKeep: config.get<number>('reviewNoiseFilter.minConfidenceToKeep', 0.9),
	});
	if (filterResult.suppressedCount > 0) {
		ctx.outputChannel.appendLine(`[Agent] Review noise filter suppressed ${filterResult.suppressedCount} build-verifiable finding(s)`);
	}
	return filterResult.result;
}

export const synthesisStep: AgentStep<DeepReview, SynthesisResult> = {
	name: 'synthesis',
	label: 'Synthesizing final review…',

	async execute(deepReview: DeepReview, ctx: AgentContext): Promise<SynthesisResult> {
		ctx.reportProgress('Step 5/5 — Synthesizing final review…');
		ctx.outputChannel.appendLine('[Agent] Step 5: Synthesis');

		const callAI = ctx.stepResults.get('callAI');

		// If no self-critique or no AI caller, return the deep review as-is
		if (!ctx.config.selfCritique || !isAICallerFn(callAI)) {
			ctx.outputChannel.appendLine('[Agent] Step 5: Returning deep review without self-critique');
			return {
				finalReview: deepReview.reviewMarkdown,
				structuredFindings: deepReview.structuredReview ?? applyReviewNoiseFilter(normalizeReviewResult(deepReview.reviewMarkdown, ctx.diff), ctx),
			};
		}

		// Retrieve diff analysis for additional context with runtime validation
		const rawDiffAnalysis = ctx.stepResults.get('analyzeDiff');
		const diffAnalysis: DiffAnalysis | undefined =
			isDiffAnalysis(rawDiffAnalysis) ? rawDiffAnalysis : undefined;

		const prompt = `You are an expert code reviewer performing a self-critique of your own review.

Below is a code review that was generated for a diff. Your task is to:

1. **Remove false positives** — Delete any findings that are incorrect or not actually present in the code.
2. **Prioritize** — Reorder findings so the most important ones come first.
3. **Consolidate** — Merge duplicate or overlapping findings.
4. **Add summary** — Add a brief "Summary" section at the top with 2-3 sentences about the overall quality.
5. **Preserve formatting** — Keep the severity badges (🔴/🟠/🟡/🟢) and Markdown formatting.

${diffAnalysis ? `Diff summary: ${diffAnalysis.summary}` : ''}

**Original Review:**
${deepReview.reviewMarkdown}

**Original Diff (for verification):**
\`\`\`diff
${ctx.diff.substring(0, 6000)}
\`\`\`

Output the refined review in full. Do not add meta-commentary about what you changed — just output the improved review.`;

		try {
			const refinedReview = await callAI(prompt);
			const parsed = normalizeReviewResult(refinedReview, ctx.diff);
			const selected = selectSynthesisStructuredFindings(parsed, deepReview.structuredReview, refinedReview);
			const keptDeepReviewFindings = selected !== parsed;
			ctx.outputChannel.appendLine(keptDeepReviewFindings
				? '[Agent] Step 5: Self-critique markdown did not parse; kept deep-review findings'
				: `[Agent] Step 5: Self-critique completed (${refinedReview.length} chars)`);

			return {
				finalReview: refinedReview,
				selfCritiqueNotes: keptDeepReviewFindings
					? 'Self-critique markdown did not parse; kept deep-review findings'
					: `Self-critique refined ${deepReview.reviewMarkdown.length} → ${refinedReview.length} chars`,
				structuredFindings: applyReviewNoiseFilter(selected, ctx),
			};
		} catch (err) {
			ctx.outputChannel.appendLine(`[Agent] Step 5: Self-critique failed (non-fatal): ${err}`);
			const hasExistingFindings = !!deepReview.structuredReview;
			const structuredFindings = hasExistingFindings
				? deepReview.structuredReview
				: applyReviewNoiseFilter(normalizeReviewResult(deepReview.reviewMarkdown, ctx.diff), ctx);
			if (!hasExistingFindings) {
				ctx.outputChannel.appendLine('[Agent] Step 5: structuredReview missing from deep review; re-parsing markdown');
			}
			return {
				finalReview: deepReview.reviewMarkdown,
				structuredFindings,
			};
		}
	},
};
