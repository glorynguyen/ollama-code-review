# Next Feature Suggestions for Ollama Code Review

## Current State

All roadmap features (F-001 through F-034, F-037, F-043, F-044), plus F-045 and F-047, are shipped. The extension has comprehensive coverage of: multi-provider AI reviews, findings navigation, single-finding and batch fixes, annotations, analytics, review coverage, sidebar chat, inline edit, secret scanning, model recommendations, and more.

## Completed review-loop and agent runtime work

- **F-054 Verified Fix Loop** — build/lint/test verification after AI fixes.
- **F-055 Finding Lifecycle** — stable fingerprints, dismiss/accept-risk suppressions.
- **F-056 CI Review Gate 2.0** — SARIF, GitHub annotations, GitLab Code Quality, baselines.
- **F-057 Adaptive Review Planner** — local risk scoring and profile recommendation.
- **F-058 Supply Chain 2.0** — fixed versions, license policy, CycloneDX SBOM.
- **F-059 Review Quality Lab** — model benchmark with recall, false positives, and anchor accuracy.
- **F-060 CI Remediation** — SARIF ingestion, bounded verified agent jobs, explicit approval before apply, post-apply verification in a fresh candidate copy with separate evidence, read-only status aggregation, feedback learning with failure-stage recommendations and recovery metrics, explicit linked retries capped at two attempts, Markdown CI summaries, and a loopback-only CLI adapter through MCP and authenticated HTTP.
- **F-039 Review Trend Alerts** — rolling same-repo/branch baselines, strict greater-than-threshold warnings, a 7-day dashboard sparkline, and explicit opt-in Slack/Teams trend notifications.
- **F-061 Agentic Regression Triage** — read-only trend + CI planning with root-cause hypotheses, bounded recommendations, and MCP/authenticated HTTP adapters; no automatic retry, apply, push, or deploy.
- **F-062 Test-first Agentic Remediation** — red/green regression tests in disposable candidates with secret scanning, stale-file checks, and approval-gated source/test apply through MCP and authenticated HTTP.
- **F-063 Agentic Review Feedback Optimizer** — read-only lifecycle/benchmark/CI analysis with prioritized profile/prompt/model recommendations, minimum-sample thresholds, and approval/validation gates through MCP and authenticated HTTP.
- **F-064 Agentic Review Change Simulator** — read-only baseline/candidate what-if analysis with ranked promote, keep, and manual-review decisions, aggregate-only inputs, and approval/validation gates through MCP and authenticated HTTP.
- **F-065 Agentic Review Rollout Planner** — read-only dry-run canary planning with bounded sample size, schedule, canary percentage, rollback thresholds, and explicit approval gates through MCP and authenticated HTTP.
- **F-066 Agentic Knowledge Steward** — read-only knowledge/rule recommendations from aggregate lifecycle, benchmark, CI, and pattern signals with existing-knowledge deduplication and approval/validation gates through MCP and authenticated HTTP.
- **F-067 Agentic Review Loop Orchestrator** — read-only feedback, simulation, rollout, and knowledge stages with dependency gates, combined validation, and explicit approval boundaries through MCP and authenticated HTTP.
- **F-068 Agentic Remediation Workflow Orchestrator** — read-only CI/test-first triage, remediation, verification, and optional rollout-evaluation stages with bounded job history, stable IDs, aggregate status, dependency/cancellation/manual-review gates, and explicit approval boundaries through MCP and authenticated HTTP.
- **F-069 Agentic Review Rollout Evaluator** — read-only canary outcome evaluation with stable run/job/finding/candidate IDs, aggregate metrics, minimum sample evidence, promotion/continue/rollback-review decisions, rollback thresholds, and explicit approval boundaries through MCP and authenticated HTTP.
- **F-070 Agentic Remediation Outcome Learner** — read-only bounded CI/test-first outcome learning with stable finding/job IDs, failure-stage patterns, recovery and verification metrics, red/green test-first evidence, and approval-gated retry/test-first/manual-review/monitor recommendations through MCP and authenticated HTTP.
- **F-071 Agentic Review Outcome Knowledge Loop** — read-only outcome-driven knowledge/rule recommendations with F-070/F-066 aggregate input shapes, stable references, file glob/category targets, existing-knowledge deduplication, and benchmark/manual-review validation through MCP and authenticated HTTP.
- **F-072 Agentic Review Safety Governor** — read-only retry, test-first, apply, and rollout decisions with bounded job-history loading, stable IDs, aggregate usage, verified-applied dependencies, cancellation/approval/manual-review gates, and F-069 rollout budgets through MCP and authenticated HTTP.
- **F-073 Agentic Review Evidence Graph** — read-only bounded lineage across review, remediation, verification, rollout, and knowledge with stable node/edge IDs, aggregate metrics, missing-link manual review, and explicit approval boundaries through MCP and authenticated HTTP.
- **F-074 Agentic Review Decision Audit** — read-only aggregate safety/evidence decisions, reason categories, approval/dependency/evidence bottlenecks, manual-review groups, and per-kind evidence summaries through MCP and authenticated HTTP.
- **F-075 Agentic Remediation Playbook** — read-only bounded test-first, verification, retry, apply, and rollout-evaluation steps from aggregate F-070/F-071 patterns with stable IDs, dependencies, approval gates, and latest-verified-applied rollout evidence through MCP and authenticated HTTP.
- **F-076 Agentic Remediation Risk Score** — read-only 0–100 ranked risk scores for F-070 findings and F-075 playbook steps with reason categories, aggregate counts, dependencies, validation, approval metadata, and 30-pattern/20-item bounds through MCP and authenticated HTTP.
- **F-077 Agentic Remediation Portfolio Planner** — read-only dependency-aware selection of at most five risk-scored F-075 playbook steps with stable IDs, risk bands, attempt/run/job budget totals, separate manual-review/blocked lists, and approval gates through MCP and authenticated HTTP.
- **F-035 File-Type Templates** — glob-based prompt guidance from `.ollama-review.yaml`.
- **F-036 TODO Finder** — TODO/FIXME/HACK/XXX detection in added lines.
- **Agent Runtime and Observability** — VS Code-independent verified loop, HTTP/MCP job adapters, dashboard metrics, benchmark history, and dry-run schedule planning.
- **Agent Persistence** — opt-in terminal job and evaluation-run storage; generated fix content is omitted and active or approval-required jobs are not restored.

The items below are kept for historical context. F-048 (Findings Persistence) is already implemented and is no longer the recommended next step.

## Top Feasible Feature Suggestions

Ranked by **impact x feasibility**, building on existing infrastructure:

---

### 1. Batch Fix All Findings (F-045) — **Implemented**

**What:** A "Fix All" button in the Findings Explorer toolbar that iterates through all actionable findings and generates AI fixes in sequence (or parallel), presenting a unified diff preview for the user to accept/reject per file.

**Why it's the natural next step:**
- F-033 (Quick Fix) already handles single findings — this extends the loop
- `FindingsTreeProvider.getFindings()` already returns all parsed findings
- `generateFix()` in `src/commands/aiActions.ts` already generates fixes
- `FixPreviewPanel` already previews diffs
- Users currently must click the wrench icon on each finding individually — tedious for reviews with 10+ findings

**Implemented with:**
- `src/commands/findingsCommands.ts` — `fixAllFindings` command, progress loop, skipped-finding handling, and batch preview launch
- `src/codeActions/fixAction.ts` — batch preview panel, overlap filtering, bottom-to-top apply ordering, and stale-code recovery
- `package.json` — command contribution and Findings Explorer toolbar action
- `src/test/batchFix.test.ts` — command contribution, overlap filtering, sorting, validation, and apply behavior

---

### 2. Review Diff Caching / Deduplication (F-046) — **Implemented**

**What:** Hash the review prompt (diff + profile + skills + model) and cache the result. If the same diff is reviewed again with the same config, return the cached result instantly instead of making an API call. Show a "(cached)" badge.

**Why:** Saves API costs and time. Users often re-run reviews after switching tabs or restarting VS Code. The analytics store (`review-scores.json`) already persists data — this follows the same pattern.

**Implemented with:**
- `src/reviewCache.ts` — hash-based cache with TTL and max-entry pruning
- `src/commands/index.ts` — cache lookup/storage around structured review generation
- `src/reviewProvider.ts` — metrics data and cache state
- `src/reviewPanelHtml.ts` — "Cached" badge and cache metadata in System Info
- `package.json` — `cache.enabled`, `cache.ttlMinutes`, and `cache.maxEntries` settings

---

### 3. Review Coverage Tracking (F-047) — **Implemented**

**What:** Track which files in the workspace have been reviewed (and when), and show a "Review Coverage" tree view or status bar indicator. Highlight un-reviewed files in the explorer with a decoration. Goal: help teams ensure all critical files get reviewed.

**Why:** The analytics tracker already stores `filesReviewed` per review entry. This feature surfaces that data in a useful way. Pairs well with the existing Findings Explorer sidebar.

**Implemented with:**
- `src/reviewCoverage/coverageProvider.ts` — TreeDataProvider showing never-reviewed, stale, reviewed-with-findings, and recently reviewed files
- `package.json` — Coverage view, commands, menus, activation event, and settings
- `src/commands/index.ts` — refresh/copy/open/review/restore commands and coverage refresh after reviews
- `docs-site/docs/features/continuous-feedback.md` — docs-site user guide entry
- `docs-site/docs/reference/settings.md` — docs-site settings reference
- `src/test/reviewCoverage.test.ts` — grouping logic and contribution coverage

---

### 4. Findings Persistence Across Sessions (F-048) — **Implemented**

**What:** The last review's findings and inline annotations are persisted to global storage and restored on activation, with review-age metadata.

**Why:** Users retain context when they close and reopen VS Code without running the review again.

**Implemented with:**
- `src/reviewScore.ts` — persists restorable review scores, findings, and diffs in `review-scores.json`.
- `src/commands/index.ts` — restores the latest findings and annotations during activation.

---

### 5. Smart Review Suggestions (F-049) — **Implemented**

**What:** After a review completes, show a "Suggested Actions" panel with prioritized next steps: "3 findings are auto-fixable", "Run security profile for auth changes detected", "Related PR #42 had similar findings". Uses the existing findings data + diff analysis to surface contextual suggestions.

**Why:** Connects the dots between existing features (findings, profiles, PR integration, knowledge base) into an intelligent workflow assistant.

**Implemented with:**
- `src/smartSuggestions/types.ts` — Type definitions (SmartSuggestion, SuggestionInput, SuggestionResult)
- `src/smartSuggestions/analyzer.ts` — Core logic: fix, profile, trend, and workflow suggestion generators
- `src/smartSuggestions/index.ts` — Barrel exports
- `src/commands/index.ts` — Integration after review completion (post-notifications, pre-panel display)
- `src/test/smartSuggestions.test.ts` — 38 unit tests with full coverage
- `docs-site/docs/features/smart-suggestions.md` — User documentation

---

## Recommendation

The review loop and agent runtime architecture now include Review Core, a verified agent loop, HTTP/MCP job transports, observability, benchmark history/schedule planning, and opt-in terminal job/evaluation persistence. The VS Code composition root now supplies AI generation, candidate-workspace verification, approval-gated apply edits, and post-apply verification in a fresh candidate copy to MCP. The standalone HTTP server still needs an opt-in host startup. Active and approval-required jobs are not restored after a restart.

Validation priorities:

1. Run the deterministic Review Quality Gate and keep it in CI.
2. Exercise the job lifecycle through loopback HTTP/MCP with a fake runtime, including verification failure, denial, and cancellation.
3. Inspect the observability JSON and HTML dashboard with real job and benchmark fixtures.
4. Review benchmark history and per-model schedule plans before approving any paid live run.
5. Only after explicit approval, run an opt-in live-provider benchmark and enable the disabled CI schedule template.

After that, revisit the remaining product proposal: F-053 (team scorecard). F-064 Agentic Review Change Simulator, F-065 Agentic Review Rollout Planner, F-066 Agentic Knowledge Steward, F-067 Agentic Review Loop Orchestrator, F-068 Agentic Remediation Workflow Orchestrator, F-069 Agentic Review Rollout Evaluator, F-070 Agentic Remediation Outcome Learner, F-071 Agentic Review Outcome Knowledge Loop, F-072 Agentic Review Safety Governor, F-073 Agentic Review Evidence Graph, F-074 Agentic Review Decision Audit, F-075 Agentic Remediation Playbook, F-076 Agentic Remediation Risk Score, and F-077 Agentic Remediation Portfolio Planner are now implemented as read-only planners/evaluators/learners/governors/graph builders/auditors/playbook builders/risk scorers/portfolio planners with bounded/aggregate inputs, dependency gates, dry-run boundaries, and explicit approval/validation gates.
