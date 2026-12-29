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
import { filterReviewNoise, normalizeReviewResult, type ValidatedStructuredReviewFinding, type ValidatedStructuredReviewResult } from '../../reviewFindings';

const SEVERITY_BADGE = /[🔴🟠🟡🟢]/;

/**
 * Self-critique is asked for free-form markdown, which re-parses into lossy
 * `legacy-*` findings. Keep the deep-review finding when that prose still
 * names its title or `file:line`, so anchors survive and a removed finding
 * stays removed. A structured payload with an empty findings array but
 * severity badges still in the summary is the same failure: keep the
 * deep-review findings. An explicit empty result without badges still wins,
 * and any non-legacy parsed findings replace the previous set.
 */
function selectSynthesisStructuredFindings(
	parsed: ValidatedStructuredReviewResult,
	fallback: ValidatedStructuredReviewResult | undefined,
	refinedReview: string,
): ValidatedStructuredReviewResult {
	const fallbackFindings = fallback?.findings ?? [];
	const parsedIsLegacy = parsed.findings.length > 0 && parsed.findings.every(finding => finding.id.startsWith('legacy-'));

	if (!parsedIsLegacy) {
		const keptDeepReviewFindings =
			parsed.findings.length === 0 &&
			SEVERITY_BADGE.test(refinedReview) &&
			fallbackFindings.length > 0;
		return keptDeepReviewFindings && fallback ? fallback : parsed;
	}

	if (!fallback || fallbackFindings.length === 0) {
		return parsed;
	}

	const kept = fallbackFindings.filter(finding => findingStillMentioned(finding, refinedReview));
	if (kept.length === 0) {
		return parsed;
	}

	return {
		...fallback,
		findings: kept,
	};
}

function findingStillMentioned(finding: ValidatedStructuredReviewFinding, review: string): boolean {
	const haystack = review.toLowerCase().replace(/\s+/g, ' ');
	const title = finding.title.trim().toLowerCase().replace(/\s+/g, ' ');
	if (title.length >= 8 && haystack.includes(title)) {
		return true;
	}

	const anchor = finding.anchor;
	if (!anchor) {
		return false;
	}

	return haystack.includes(`${anchor.file}:${anchor.line}`.toLowerCase());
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
			const keptLegacyAnchors = keptDeepReviewFindings && parsed.findings.some(finding => finding.id.startsWith('legacy-'));
			ctx.outputChannel.appendLine(keptDeepReviewFindings
				? (keptLegacyAnchors
					? '[Agent] Step 5: Self-critique was markdown; kept deep-review anchors for findings still mentioned'
					: '[Agent] Step 5: Self-critique dropped structured findings; kept deep-review findings')
				: `[Agent] Step 5: Self-critique completed (${refinedReview.length} chars)`);

			return {
				finalReview: refinedReview,
				selfCritiqueNotes: keptDeepReviewFindings
					? (keptLegacyAnchors
						? 'Self-critique was markdown; kept deep-review anchors for findings still mentioned'
						: 'Self-critique dropped structured findings; kept deep-review findings')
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
