# Review Loop & Quality Gates

This page covers the review-loop features added after v7.2.0. They connect the existing review pipeline to finding lifecycle, fix verification, supply-chain checks, and model benchmarking.

## Finding lifecycle

Every finding gets a stable fingerprint based on its file and normalized message. Across reviews the extension now distinguishes:

- **New** — first time this issue is seen.
- **Recurring** — seen before and still present.
- **Resolved** — present in the previous review but gone now.
- **Dismissed / accepted risk** — intentionally suppressed until an expiry date.

The Findings Explorer shows new/recurring badges. Use **Dismiss Finding with Reason** or **Accept Finding Risk** from the inline actions to suppress noise with an audit trail. **Export Finding Baseline** writes `.ollama-review/baseline.json` for CI baselines.

Setting: `findingLifecycle.enabled` (default `true`).

## Verified fix loop

After an AI fix is applied, the extension can run the project verification commands before removing the finding:

1. Typecheck / lint / tests from existing `package.json` scripts, or explicit commands.
2. The finding is removed only when the model says it is resolved **and** the checks pass.
3. A verification report with exit codes and output is written to the **Ollama Code Review** output channel.

This is opt-in because commands run in your workspace. Enable `verification.enabled` and optionally set `verification.commands` (for example `npm run typecheck`).

Run the checks manually with **Ollama Code Review: Run Fix Verification Checks**.

## Verified agent jobs and observability

The VS Code-independent core also provides a runtime-neutral verified job API:

1. Generate a candidate fix through a host callback.
2. Run verification and require it to pass.
3. Wait for explicit approval or denial.
4. Invoke the host apply callback only after approval.
5. When the host enables post-apply verification, run the checks again against a fresh candidate copy of the already-applied source and store the result separately from pre-apply verification.

The extension composition root now supplies a production VS Code runtime to MCP. It reads the finding file and generates a replacement for the finding's source line without modifying the source or other lines. When `verification.enabled` is true, verification commands run in a temporary candidate workspace; the copy has explicit file/byte limits and excludes `.git` and symlinks. The candidate is removed after verification, including when verification throws. Generated fixes are scanned for hardcoded secrets, and invalid verification timeouts use safe defaults. The real source is not changed before approval, and apply uses a VS Code workspace edit only after approval. If the source or open editor content changed after verification, apply is aborted. After apply, the VS Code runtime verifies the applied source in another disposable candidate copy without writing another replacement or running commands in the source workspace. An explicit post-apply failure is reported as `post_apply_verification_failed`; it does not automatically roll back, approve, push, deploy, or post a PR comment. Verification remains disabled by default, so jobs stop at `verification_unavailable` until trusted commands are enabled. Findings must include both `file` and `line` for this adapter.

Jobs can be inspected through MCP (`list_agent_jobs`, `get_agent_job`, and `get_agent_observability`) or the opt-in loopback HTTP API. The HTTP dashboard is available at `GET /api/agent/observability/dashboard`; JSON metrics are available at `GET /api/agent/observability`. The standalone HTTP server still requires a host to start it with the same job manager.

Observability includes job status and duration, pre-apply and post-apply verification outcomes, approval, and apply-failure rates, weighted recall, false-positive rate, anchor accuracy, and per-provider/model evaluation history. Transport authentication and write-access checks remain mandatory. Set `ollama-code-review.agentPersistence.enabled` to `true` to persist terminal job history and successful benchmark evaluation runs in VS Code global storage. Generated fix content is omitted, and active or `approval_required` jobs are not restored after a restart because their pending execution or approval cannot survive safely.

## CI remediation from SARIF

The agent runtime can turn CI SARIF results into normal verified agent jobs. With MCP write tools enabled, call `create_ci_remediation_jobs` with `sarif`, `candidate_workspace_root`, and optional `max_jobs` (default `5`, maximum `20`) or `include_notes`. The loopback HTTP equivalent is `POST /api/agent/ci-remediation` with `sarif`, `candidateWorkspaceRoot`, and optional `maxJobs` or `includeNotes`; it uses the same token authentication as the other job routes.

Only error and warning results with a workspace-relative artifact URI and a positive `startLine` are eligible. Notes are excluded unless `includeNotes` is enabled. Absolute paths, path traversal, missing anchors, and duplicate findings are skipped. Each eligible result becomes a regular agent job: generation happens first, verification must pass, and source apply still requires explicit approval. The feature does not commit, push, deploy, or rerun CI automatically.

Creation responses include `jobIds`. To follow a remediation run, pass them to the read-only MCP tool `get_ci_remediation_status` as `job_ids`. It aggregates applied, pending, approval-required, pre-apply verification, post-apply verification, and unsuccessful counts and returns a Markdown summary with a separate Post-apply column. The authenticated HTTP equivalent is `POST /api/agent/ci-remediation/status` with `{ "jobIds": ["job-1"] }`. The standalone `ollama-review-ci-remediate` CLI wraps these calls, reads `OCR_MCP_TOKEN`, and accepts only literal HTTP endpoints on `127.0.0.1`.

The status response also includes read-only `feedback` analysis. It groups job history for the selected finding IDs in chronological order, records the latest failure stage (`generate`, `pre_apply_verification`, `approval`, `apply`, `post_apply_verification`, or `runtime`), and recommends `retry_with_approval` only when a pre-apply `verification_failed` job has fewer than two recorded attempts. A second failed attempt, post-apply failure, or runtime/apply error recommends `manual_review`; successful, active, cancelled, and denied jobs do not receive a retry recommendation. `recoveryRate` is the share of findings with an earlier unsuccessful job and a later `applied` job among findings with any unsuccessful job. The analyzer uses existing terminal-job persistence when enabled and never includes generated fix content.

To execute an eligible recommendation, call the write-gated MCP tool `retry_agent_job` with `job_id` and `candidate_workspace_root`, or the authenticated HTTP route `POST /api/agent/jobs/:id/retry` with `{ "candidateWorkspaceRoot": "..." }`. The CLI equivalent is `ollama-review-ci-remediate --retry-job job-1 --workspace .` instead of `--sarif`. Retry is allowed only for the latest CI `verification_failed` job when there is no active/later job or existing retry and the finding has fewer than two attempts. The new job stores `retryOf` and `attempt`, reuses the same finding, and receives only the previous job ID, status, and attempt in its generation context—never generated fix content or raw verification output. It runs pre-apply verification again, requires explicit host approval before apply, and then performs optional post-apply verification in a fresh candidate copy. Post-apply and runtime failures remain `manual_review`; no automatic retry, apply, rollback, push, deploy, or PR comment is performed.

The Markdown summary and CLI JSON expose these recommendations, retry linkage, and recovery counts. The summary can be copied into a CI log or PR manually; the status APIs and CLI do not approve jobs, post comments, push changes, or independently rerun verification. Post-apply verification is performed by the host after an approved apply, and a failed post-apply check makes the CLI exit unsuccessfully without rolling back the edit.

## Agentic regression triage

`get_regression_triage` is a read-only MCP planning tool for coding agents. It combines bounded CI remediation history with optional aggregate F-039 trend evidence and returns a status, priority, root-cause hypotheses, evidence, and recommended next actions. It does not call an AI provider, execute verification commands, or change files.

Call it with optional `job_ids` (maximum 20, unique) and an optional `trend` object containing `repo`, `branch`, `currentScore`, `baselineAverage`, `dropPercent`, and optional `thresholdPercent`, `windowDays`, and `sampleSize`. Omit `job_ids` to use the latest bounded CI history. Job IDs select the CI context; the planner does not infer repository/branch metadata from jobs. A trend signal is present only when `dropPercent` is strictly greater than the threshold (default `20`); exactly 20% does not alert. The response includes a Markdown `summary` and never includes review text, findings, diffs, generated fixes, or raw verification output.

The authenticated loopback HTTP equivalent is `POST /api/agent/regression-triage` with the same fields in camelCase (`jobIds`, `trend`). It requires the same token as other job routes. `retry_with_approval` actions recommend the existing write-gated `retry_agent_job` tool, but the planner never executes it. `manual_review`, `monitor`, and `none` do not recommend an automatic mutation. Any actual retry, apply, push, deploy, or comment still requires the existing explicit approval flow.

## Test-first agentic remediation

`create_test_first_job` is an opt-in, write-gated MCP tool for a red/green remediation workflow. The authenticated loopback HTTP equivalent is `POST /api/agent/test-first` with `finding` and `candidateWorkspaceRoot`; it uses the same token and workspace-boundary checks as other job routes.

The host must provide a finding with `file` and `line`, enable `verification.enabled`, and configure trusted verification commands. The workflow is:

1. Generate a focused regression test and scan it for hardcoded secrets.
2. Stage the test only in a disposable candidate workspace and run it against the unfixed source. The run must execute and fail; a passing or unavailable pre-fix test stops the job before fix generation.
3. Generate a fix and run ordinary verification plus the focused test against the fixed candidate. Both must pass before approval is requested.
4. Wait for explicit approval. Only then apply the source edit and the approved test-file change, followed by optional post-apply verification in a fresh candidate copy.

Existing test files are appended only after stale-content checks; new test files are created only inside the candidate until approval. Source and test files are never changed before approval. Generated test code and raw test output are not included in persisted `testFirst` evidence, and generated fix content remains omitted from persistence. Duplicate active jobs for the same finding are rejected, and test-first CI jobs cannot use the ordinary `retry_agent_job` path or ordinary CI feedback grouping.

If an approved test-file write fails after the source edit, the job reports an error without automatic rollback. Configure focused test commands through the host runtime when ordinary verification commands are broader than the regression test.

## Agentic review feedback optimizer

`optimize_review_feedback` is a read-only MCP planner for turning review feedback into prioritized, evidence-backed recommendations. The authenticated loopback HTTP equivalent is `POST /api/agent/review-feedback` with the same JSON fields and token requirements as other agent routes.

Inputs are aggregate only:

- `lifecycle`: optional `totalFindings`, `dismissedFalsePositives`, `acceptedRisk`, `recurring`, and `resolved` counts.
- `benchmarks`: up to 20 aggregate signals with `model`, `totalCases`, `totalExpected`, `recall`, `falsePositiveRate`, `anchorAccuracy`, and `averageScore`. Benchmark cases, diffs, findings, and raw errors are not accepted.
- `ciFeedback`: optional aggregate `failedFindings`, `manualReview`, `retryRecommended`, `recoveredFindings`, and `recoveryRate`.
- Optional `currentProfile` and `currentModel` context.

Recommendations cover false-positive noise, low recall, weak anchors, recurring findings, repeated CI remediation failures, and model comparison. A model switch is suggested only when another evaluated model has at least a 0.1 average-score advantage without lower recall. Minimums include 3 benchmark cases, 3 expected findings for recall analysis, 3 false-positive dismissals, 3 recurring findings, and 2 CI failures; insufficient evidence returns `none`.

The plan is always read-only. `approval_required` means a human must approve any profile, prompt, skill, or model change; `manual_review` is used when the evidence calls for human inspection rather than configuration tuning. Every recommendation includes aggregate evidence and either `benchmark` or `manual_review` validation. No profile, prompt, skill, model, or other configuration is changed by the planner.

## Agentic review change simulator

`simulate_review_change` is a read-only MCP what-if planner for comparing a current review configuration with candidate profile, prompt-variant, or model changes. The authenticated loopback HTTP equivalent is `POST /api/agent/review-change-simulator` with the same token requirements as other agent routes.

Inputs are aggregate only:

- `baseline`: optional target identifiers (`profile`, `model`, and `promptVariant`) plus `totalCases`, `totalExpected`, `recall`, `falsePositiveRate`, `anchorAccuracy`, and `averageScore`.
- `candidates`: up to 10 candidate signals with the same aggregate fields and a stable `id`. `promptVariant` is an identifier, not prompt content. Unknown raw payload fields, review text, findings, diffs, benchmark cases, and verification output are not copied into the plan.

Both baseline and candidate need at least 3 cases and 3 expected findings for a reliable comparison. A candidate receives `promote` only when its average-score gain is at least `0.05`, recall does not decrease, false-positive rate increases by no more than `0.05`, and anchor accuracy decreases by no more than `0.05`. Smaller gains without material regressions return `keep_baseline`; insufficient evidence returns `insufficient_evidence`, and material quality regressions return `manual_review`.

The plan ranks at most 5 simulations and includes signed metric deltas, reasons, risk, and per-candidate validation. `recommendedCandidateId` is present only for a promotable candidate. `approval_required` still requires explicit human approval and benchmark validation; insufficient evidence or regressions require manual review. The simulator never changes configuration or executes AI commands.

## Agentic review rollout planner

`plan_review_rollout` is a read-only MCP planner for turning a promotable F-064 simulation into a dry-run canary rollout plan. The authenticated loopback HTTP equivalent is `POST /api/agent/review-rollout` with the same token requirements as other agent routes.

It accepts the same `baseline` and `candidates` aggregate signals as `simulate_review_change`, plus optional `candidateId` and `rollout` options. The planner recomputes the simulation and produces an `approval_required` rollout only for a `promote` candidate. If `candidateId` is omitted, it uses the recommended candidate; when no recommendation exists, it uses the first bounded simulation to explain keep/manual-review decisions.

`rollout` options are bounded and optional:

- `sampleSize`: 3–20, default `5`.
- `canaryPercent`: 1–50, default `10`.
- `schedule.intervalMinutes`: 15–10080, default `60`.
- `schedule.maxRuns`: 1–10, default `3`.
- `rollback`: optional `recallDrop`, `falsePositiveIncrease`, `averageScoreDrop`, and `anchorAccuracyDrop` rates from `0` to `1`; each defaults to `0.05`.

The response includes the selected aggregate simulation, canary sample and schedule, rollback thresholds, reasons, and explicit approval boundaries. `dryRun` and the schedule mode are always `true`/`dry_run`. The planner never calls a provider, schedules work, changes configuration, pushes, or deploys. `approval_required` means explicit human approval is required before a live provider benchmark or configuration rollout; `manual_review` is used for insufficient evidence or quality regressions. Inputs and outputs never include raw review text, findings, diffs, benchmark cases, or verification output.

## Agentic knowledge steward

`steward_review_knowledge` is a read-only MCP planner for turning aggregate review evidence into knowledge-base or file-scoped rule recommendations. The authenticated loopback HTTP equivalent is `POST /api/agent/knowledge-steward` with the same token requirements as other agent routes.

Inputs are aggregate only:

- `lifecycle`, `benchmarks`, and `ciFeedback`: the same aggregate schemas as `optimize_review_feedback`; raw review text, findings, diffs, benchmark cases, and verification output are not accepted.
- `patterns`: up to 20 signals with a stable `id`, optional workspace-relative `fileGlob` and `category` identifiers, `total`, and optional `recurring`, `resolved`, and `falsePositives` counts. Pattern messages and raw finding content are not accepted.
- `existingKnowledgeIds`: up to 100 stable IDs of existing knowledge entries or rules, used only for deduplication. Knowledge YAML and rule content are never read or returned.

The planner returns at most five recommendations. Repeated false positives (at least 3 dismissals and a rate of at least `0.25`) produce a `knowledge` recommendation with `manual_review` validation. Recurring patterns (at least 3 recurrences and a resolution ratio below `0.5`, or no outcomes) produce a file-scoped `rule` when `fileGlob` is present, otherwise a `knowledge` recommendation, with `benchmark` validation. Low benchmark recall, weak anchors, or high false-positive rates can produce benchmark-guidance recommendations. Repeated CI remediation failures produce a `manual_review` recommendation before any knowledge update.

The response includes aggregate metrics, prioritized recommendations, evidence, targets, and explicit approval boundaries. `dryRun` is always `true`; knowledge-base changes, rule changes, configuration changes, pushes, and deploys are always `false`. Benchmark-backed knowledge/rule changes require `approval_required`; false-positive and CI evidence require `manual_review`; mixed evidence requires `benchmark_and_manual_review`. No files or configuration are changed.

## Agentic review loop orchestrator

`orchestrate_review_loop` is a read-only MCP planner that coordinates the existing F-063–F-066 planners. The authenticated loopback HTTP equivalent is `POST /api/agent/review-loop` with the same token requirements as other agent routes.

It accepts the aggregate lifecycle, benchmark, CI, baseline/candidate, rollout, pattern, and existing-knowledge inputs defined by those planners. The response contains four dependency-linked stages:

- `feedback`: feedback optimization with no upstream dependency.
- `simulation`: change simulation depending on `feedback`; it is skipped when baseline is missing.
- `rollout`: dry-run rollout depending on `simulation`; it runs only when simulation is `approval_required` with a promotable candidate.
- `knowledge`: knowledge stewardship depending on `feedback`.

A stage with `manual_review` status skips its downstream stages and preserves the reason. A combined `benchmark_and_manual_review` validation is retained in the overall plan; it does not execute anything and still requires both approval and the relevant validation before real changes. Each stage includes its status, approval requirement, validation, dependencies, and optional skipped reason.

The orchestrator never calls providers, creates jobs, changes files or configuration, pushes, or deploys. Remediation and test-first job execution remain in their existing separate explicit approval flows. Inputs and outputs remain aggregate-only and do not include raw review text, findings, diffs, benchmark cases, verification output, knowledge YAML, or rule content.

## Agentic remediation workflow orchestrator

`orchestrate_remediation_workflow` is a read-only MCP planner for the CI/test-first remediation lifecycle. The authenticated loopback HTTP equivalent is `POST /api/agent/remediation-workflow` with the same token requirements as other agent routes.

It accepts only bounded workflow inputs:

- `job_ids` (HTTP: `jobIds`): up to 20 unique CI remediation or test-first job IDs. Their finding history is loaded through the existing job manager. Omit the IDs to use the latest bounded workflow history.
- `trend` (HTTP: `trend` or `trend_alert`): the same optional aggregate F-039 trend fields as `get_regression_triage`.
- `evaluate_rollout` (HTTP: `evaluateRollout` or `evaluate_rollout`): optional boolean, default `false`, requesting a read-only rollout-evaluation stage after verified remediation.

Raw SARIF, complete jobs, findings, diffs, generated fixes, test code, and verification output are not copied into the plan or returned. The response contains stable finding/job IDs, lifecycle and failure-stage labels, aggregate verification/recovery counts, dependency-linked stages, and explicit approval boundaries; it does not expose complete job or regression-triage payloads.

The four stages are:

- `triage`: reuses bounded CI regression-triage status and recommendations, including optional aggregate trend evidence.
- `remediation`: examines the latest CI/test-first job state. Eligible CI pre-apply verification failures remain `approval_required` and recommend the existing write-gated `retry_agent_job` flow. Test-first failures require manual review and never use ordinary CI retry.
- `verification`: requires an applied job with passing pre-apply verification. Test-first jobs also require the recorded red/green evidence (a failing pre-fix run and passing post-fix run). Missing or failed required evidence routes to manual review; post-apply failures remain manual review.
- `rollout`: runs only when `evaluate_rollout` is requested and verified applied remediation is available. It returns an `approval_required` read-only evaluation plan; it does not start a rollout.

Dependencies are `triage` → `remediation` → `verification` → `rollout`. Manual review and cancellation block downstream stages, active jobs remain `pending`, and approval/retry recommendations remain `approval_required`. The overall plan is always `dryRun: true`. It never creates jobs, retries, applies changes, executes verification, changes configuration, pushes, or deploys; those actions remain in their separate explicit approval flows.

## Agentic review rollout evaluator

`evaluate_review_rollout` is a read-only MCP evaluator for aggregate canary outcomes. The authenticated loopback HTTP equivalent is `POST /api/agent/review-rollout-evaluation` with the same token requirements as other agent routes.

It accepts:

- `baseline` and `candidate`: the same aggregate target identifiers and benchmark metrics as `simulate_review_change`. The candidate has a stable `id`; raw benchmark cases, review text, findings, diffs, and other payload content are not copied into the result.
- `rollout`: optional F-065 rollout options. Sample size and rollback thresholds are reused; defaults are sample size `5` and `0.05` for each rollback rate. Schedule metadata remains `dry_run`.
- `evaluation`: aggregate canary results with a stable `runId`, optional `jobId` and `findingId`, `status` (`completed`, `running`, `failed`, or `cancelled`), `sampleSize`, `totalExpected`, and unit-interval `recall`, `falsePositiveRate`, `anchorAccuracy`, and `averageScore`. MCP accepts camelCase fields and snake_case aliases; HTTP accepts both forms.

A completed evaluation needs at least the planned sample size (minimum `3`) and at least `3` expected findings. Running or incomplete evidence returns `insufficient_evidence`; failed/cancelled runs and invalid or manual-review simulation evidence return `manual_review`.

For sufficient completed evidence, the evaluator compares canary metrics with the normalized baseline:

- `rollback_review` when recall drop, false-positive increase, average-score drop, or anchor-accuracy drop exceeds its configured rollback threshold.
- `promote` when there is no rollback breach, average score improves by at least `0.05`, recall does not decrease, false-positive increase is at most `0.05`, and anchor accuracy decreases by at most `0.05`.
- `continue` otherwise, when more observation is needed or the improvement is below the promotion threshold.

`promote` returns `approval_required` with benchmark validation; `rollback_review`, `manual_review`, and `insufficient_evidence` return `manual_review`; `continue` returns `none`. Every plan is `dryRun: true`. The evaluator never promotes, rolls back, calls providers, changes configuration, pushes, or deploys; those actions require separate explicit approval flows. Outputs contain stable IDs, aggregate metrics/deltas, reasons, thresholds, and approval boundaries only.

## Agentic remediation outcome learner

`learn_remediation_outcomes` is a read-only MCP learner for bounded CI/test-first remediation history. The authenticated loopback HTTP equivalent is `POST /api/agent/remediation-outcome-learner` with the same token requirements as other agent routes.

It accepts only `job_ids` (HTTP: `jobIds` or `job_ids`): up to 20 unique CI remediation or test-first job IDs. Their finding history is loaded through the existing job manager; omit the IDs to use the latest bounded history. Raw SARIF, complete jobs, findings, diffs, generated fixes, test code, and verification output are not accepted into the plan or returned.

The response contains stable finding/job IDs, lifecycle and failure-stage labels, attempts, recovery state, red/green test-first evidence booleans, per-finding and aggregate verification counts, actions, aggregate patterns, and explicit approval boundaries. Recommendations are:

- `retry_with_approval`: only for the latest eligible CI pre-apply verification failure with fewer than two attempts and no active/later job or existing retry. After two attempts, the finding remains `manual_review`.
- `test_first_with_approval`: for repeated generate or pre-apply verification patterns with sufficient evidence, low aggregate recovery (below 50%), and remaining bounded history. Test-first failures and exhausted retry histories remain `manual_review`; this recommendation never uses ordinary CI retry.
- `manual_review`: for approval/cancellation gates, failed or incomplete test-first evidence, post-apply failures, and outcomes that do not meet retry/test-first gates.
- `monitor`: for active, recovered, or verified applied outcomes without a new action.

A learned pattern requires at least two findings with the same failure stage; singleton patterns are omitted. Test-first candidates and aggregate pattern strategy use a 50% recovery threshold. The plan is always `dryRun: true`; it never creates jobs, retries, applies changes, executes verification, pushes, or deploys. Retry and test-first recommendations remain in their separate explicit approval flows.

## Agentic review outcome knowledge loop

`learn_review_outcome_knowledge` is a read-only MCP planner that turns aggregate remediation outcomes into knowledge/rule recommendations through the F-066 Knowledge Steward. The authenticated loopback HTTP equivalent is `POST /api/agent/outcome-knowledge-loop` with the same token requirements as other agent routes.

It accepts up to 20 bounded `outcomes` patterns, plus optional aggregate `lifecycle`, `benchmarks`, `ciFeedback`, and `existingKnowledgeIds`. Each outcome can use either shape:

- **F-070 shape:** `failureStage`, `outcomes`, and `recovered`, with optional stable `findingIds`/`jobIds`, `fileGlob`, `category`, and test-first/post-apply counts. Sanitized F-070 `patterns` can be passed directly as `outcomes`. The pattern ID defaults to `outcome-<failureStage>` unless `id` or `patternId` is supplied.
- **F-066 shape:** `id`, `total`, `recurring`, `resolved`, and optional `falsePositives`, with the same optional references and targets.

HTTP also accepts `outcome_patterns` or `patterns` and snake_case aliases such as `finding_ids`, `job_ids`, `file_glob`, and `failure_stage`. MCP uses the documented camelCase aggregate fields. Raw jobs, SARIF, findings, diffs, generated fixes, benchmark cases, verification output, and review text are not copied into the result.

The loop reuses F-066 evidence and validation gates: at least 3 pattern occurrences and 3 recurring outcomes with resolution below 50% for recurring guidance, at least 3 false-positive dismissals with a rate of at least 25% for manual-review knowledge guidance, and at least 2 failed findings with manual review or recovery below 50% for CI review. Existing knowledge/rule IDs are deduplicated by pattern ID. If `ciFeedback` is omitted, it is derived from the outcomes using the raw recovery rate; incomplete test-first evidence and post-apply failures count toward `manualReview`. An explicitly supplied `ciFeedback` takes precedence.

The response contains canonical aggregate outcome patterns, stable finding/job references, outcome/recovery/verification metrics, knowledge recommendations, validation, and approval boundaries. Every plan is `dryRun: true`; it never changes knowledge, rules, profiles, prompts, skills, models, configuration, jobs, pushes, or deploys. Explicit approval and the required benchmark or manual-review validation remain separate.

## Agentic review safety governor

`govern_review_safety` is a read-only MCP policy layer for retry, test-first, apply, and rollout requests. The authenticated loopback HTTP equivalent is `POST /api/agent/safety-governor` with the same token requirements as other agent routes.

It accepts optional bounded `job_ids` and up to 20 stable `actions`. The adapter loads only CI/test-first finding history through the existing job manager; action job references and `dependsOn` job IDs are included automatically. Each action has a stable `id`, a `type` of `retry`, `test_first`, `apply`, or `rollout`, and optional `jobId`/`findingId` references. `dependsOn` contains stable **job IDs** that must already be verified applied; active/cancelled dependencies block, while unsuccessful dependencies require manual review. Rollout actions include aggregate F-069 `baseline`, `candidate`, and `evaluation` signals plus optional `usage.runsCompleted`.

Decisions are:

- `allow_with_approval`: the request is eligible only through its existing explicit approval flow. Retry requires the latest eligible CI pre-apply verification failure with fewer than two attempts and no active job or existing retry. Test-first reuses F-070 evidence gates. Apply requires `approval_required`, passed pre-apply verification, complete red/green test-first evidence when applicable, and no other active/applied job. Rollout requires the latest verified-applied remediation, F-069 `promote` evidence, and remaining run/sample budgets.
- `block`: the request is not currently actionable because of active/cancelled work, a missing or incomplete dependency, exhausted retry/rollout budgets, insufficient/running evidence, or a non-promote canary result.
- `manual_review`: failed or incomplete evidence, rollback review, invalid/mismatched aggregate inputs, or other outcomes that need human inspection.

The response contains stable action/job/finding/run/candidate IDs, decisions, reasons, dependencies, and aggregate attempts/applied/run/canary usage. Overall status is `approval_required`, `manual_review`, `blocked`, or `none`; `requiresApproval` remains true when any action needs approval or manual review, even if another action is blocked. Every plan is `dryRun: true`; it never returns raw jobs, SARIF, findings, fixes, verification output, or review content, and never creates jobs, retries, applies, rolls out, pushes, or deploys.

## Agentic review evidence graph

`trace_review_evidence` is a read-only MCP graph builder for lineage across review findings, remediation jobs, verification, rollout runs, and knowledge recommendations. The authenticated loopback HTTP equivalent is `POST /api/agent/evidence-graph` with the same token requirements as other agent routes.

It accepts optional bounded `job_ids`, up to 20 aggregate `rollouts`, and up to 20 aggregate `knowledge` recommendations. The adapter loads only CI/test-first history through the existing job manager and automatically includes rollout/knowledge job and finding references. Rollout signals use stable `runId`, optional `jobId`/`findingId`/`candidateId`, `status`, `decision`, and optional `sampleSize`/`totalExpected` counts. Knowledge signals use a stable `id`, optional `patternId`/`findingIds`/`jobIds`, `kind`, `validation`, and optional `status`. HTTP also accepts `rollout_evaluations`, `knowledge_recommendations`, and snake_case aliases.

The graph contains bounded, namespaced nodes and deterministic edges:

- `review-…`: aggregate finding status and verification/test-first/post-apply counts.
- `remediation-…`: stable job status, finding linkage, and approval metadata.
- `verification-…`: `passed`, `failed`, `pending`, or `not_run` evidence state with aggregate counts. Passed pre-apply verification is shown as `passed` even while the job is still awaiting apply approval.
- `rollout-…`: stable run/candidate references, decision status, dependencies, and optional sample counts. Running or insufficient evidence remains gated for manual review.
- `knowledge-…`: stable recommendation/pattern references, validation, dependencies, and approval state.

Bounds are 20 jobs, 20 rollouts, 20 knowledge recommendations, 100 nodes, and 200 edges; omitted counts are reported. Missing stable linkage becomes `manual_review`, while empty history is `partial`. Overall status is `complete`, `partial`, `approval_required`, or `manual_review`, with aggregate active/approval/manual/failed/cancelled metrics. Every graph is `dryRun: true`; it never returns raw jobs, SARIF, findings, fixes, verification output, benchmark cases, or review content, and never executes a node, edge, rollout, knowledge change, push, or deploy.

## Agentic review decision audit

`audit_review_decisions` is a read-only MCP audit over the sanitized F-072 safety plan and F-073 evidence graph. The authenticated loopback HTTP equivalent is `POST /api/agent/decision-audit` with the same token requirements as other agent routes.

It accepts the same bounded `job_ids`, stable `actions`, aggregate `rollouts`, and aggregate `knowledge` signals as the two planners. The adapter shares job/finding references across both planners so action-only jobs are included in the evidence audit. Explicit `job_ids` remain unique and bounded.

The response contains only aggregate audit data:

- **Action decisions:** stable action IDs, type, decision, target IDs, approval state, dependencies, and reason categories such as `retry_ready`, `apply_blocked`, `budget_exhausted`, or `dependency_missing`.
- **Bottlenecks:** bounded approval, blocked, dependency, evidence, and manual-review entries with deterministic IDs and stable action/node/job/finding/run references.
- **Manual-review groups:** reason-category counts plus stable action/node ID lists, capped at 20 groups.
- **Evidence summaries:** per-kind totals for review, remediation, verification, rollout, and knowledge with passed, failed, active, incomplete, approval, manual-review, and cancelled counts.

Bottlenecks are capped at 20 and omitted counts are reported. Overall status is `complete`, `partial`, `blocked`, `approval_required`, or `manual_review`. Raw reason texts, complete jobs, graph nodes, graph payloads, SARIF, findings, fixes, verification output, and review content are never returned. Every audit is `dryRun: true`; it never executes an action, rollout, knowledge change, push, or deploy.

## Agentic remediation playbook

`plan_remediation_playbook` is a read-only MCP planner that turns bounded job history and aggregate F-070/F-071 outcome patterns into a proposed remediation sequence. The authenticated loopback HTTP equivalent is `POST /api/agent/remediation-playbook` with the same token requirements as other agent routes.

It accepts optional bounded `job_ids`, `outcomes` or `patterns` (provide only one), and optional `evaluate_rollout`. Outcome patterns accept both F-070 `failureStage`/`outcomes`/`recovered` and F-071 `id`/`total`/`recurring`/`resolved` shapes, with optional stable finding/job references. HTTP also accepts `outcome_patterns`, `patterns`, and snake_case aliases. The adapter derives canonical patterns through the existing outcome learner and knowledge loop, deduplicates finding references, and never accepts raw jobs, SARIF, findings, fixes, verification output, benchmark cases, or review content.

The plan contains at most **five** steps:

- `test_first` → `verify` → `apply` for approval-gated test-first remediation.
- `verify` → `retry` for eligible CI pre-apply verification failures.
- `verify` for benchmark or manual-review validation.
- `verify` → `rollout` for monitor patterns only when `evaluate_rollout=true` and the latest referenced remediation job is verified applied.

Every step has a stable ID, pattern/finding/job references, `dependsOn`, validation, and `approvalRequired: true`. Manual-review patterns stop at a manual `verify` step. Rollout evaluation is never proposed from an older applied job when the latest job failed. The response reports aggregate pattern/step/type counts and omitted patterns/steps. Overall status is `approval_required`, `manual_review`, `partial`, or `none`; every plan is `dryRun: true` and never creates jobs, retries, executes verification, applies, rolls out, pushes, or deploys.

## Agentic remediation risk score

`score_remediation_risk` is a read-only MCP risk scorer for F-070 remediation findings and F-075 playbook steps. The authenticated loopback HTTP equivalent is `POST /api/agent/remediation-risk` with the same token requirements as other agent routes.

It accepts the same bounded `job_ids`, `outcomes` or `patterns`, and optional `evaluate_rollout` inputs as the playbook planner. The adapter reuses F-075 job selection and pattern derivation, combines aggregate F-070/F-071 evidence, and never accepts raw jobs, SARIF, findings, fixes, verification output, benchmark cases, raw reasons, or review content.

Each ranked item contains:

- A stable finding or playbook-step ID, optional playbook ID, playbook `stepType`, and a **0–100 score** with `low`, `medium`, `high`, or `critical` band.
- Aggregate attempts, outcomes, recovered counts, dependencies, validation, approval state, and manual-review state.
- Bounded reason categories such as `failure_stage`, `retry_budget_exhausted`, `unrecovered_outcomes`, `test_first_incomplete`, `post_apply_failed`, `dependencies_unresolved`, `manual_review`, and `recovered_evidence`.

Scores use failure-stage weight, retry budget, unresolved outcomes, verification/test-first/post-apply gaps, dependencies, approval/manual-review gates, and recovered or verified-applied evidence. Inputs are capped at 30 patterns and outputs at 20 ranked items with omitted counts and at most eight reason categories per item. Overall status is `complete`, `partial`, `approval_required`, `manual_review`, or `none`. Every plan is `dryRun: true`; scoring never creates jobs, retries, executes verification, applies, rolls out, pushes, or deploys.

## Agentic remediation portfolio planner

`plan_remediation_portfolio` is a read-only MCP planner that selects a bounded remediation portfolio from F-070/F-071 outcomes and F-076 risk-scored F-075 playbook steps. The authenticated loopback HTTP equivalent is `POST /api/agent/remediation-portfolio` with the same token requirements as other agent routes.

It accepts the same bounded `job_ids`, `outcomes` or `patterns`, and optional `evaluate_rollout` inputs as the risk scorer. The adapter maps F-076 playbook items with `stepType` into candidates, preserving stable IDs, risk scores/bands, dependencies, validation, approval state, and attempt evidence. Raw jobs, SARIF, findings, fixes, verification output, benchmark cases, raw reasons, and review content are never accepted or returned.

The planner selects at most **five** dependency-ready playbook steps by risk rank:

- Dependencies must already be selected; unresolved or blocked dependencies are reported separately.
- Manual-review candidates are returned in `manualReview`, not executed or silently promoted.
- Retry candidates use a two-attempt budget, rollout candidates a three-run budget, and other steps a one-job budget. Exhausted budgets are blocked.
- Selections include stable IDs, risk bands, dependencies, validation, approval state, and per-candidate budget usage. Aggregate attempt/run/job budget totals and omitted counts are reported.

Overall status is `complete`, `partial`, `approval_required`, `manual_review`, or `none`. Every plan is `dryRun: true`; it never creates jobs, retries, executes verification, applies, rolls out, pushes, or deploys.

## Adaptive review planner

The planner scores a diff locally before a review using signals such as:

- security-sensitive paths (auth, payments, crypto, sessions, tokens)
- dependency manifest changes
- tests changed or missing
- historical hotspot files
- diff size and public API changes

It recommends a risk level, review mode, profile, and context depth. Enable `reviewPlanner.enabled` to apply the recommended profile automatically, or run **Plan Review (Adaptive)** to inspect the plan first.

## Supply-chain review

Dependency review now adds:

- **Fixed-version guidance** from OSV advisories.
- **License policy checks** against `package-lock.json`.
- **CycloneDX SBOM export** via **Export CycloneDX SBOM**.

Configure license policy under `dependencyReview.licensePolicy.allowed` and `denied`.

## Review Quality Lab

Run **Run Review Quality Benchmark** to score one or more models on labeled review cases. The report includes:

- recall of expected findings
- false-positive rate
- anchor accuracy (file + line)
- average case score and duration

Choose the built-in smoke set or open your own JSON file with `id`, `diff`, and `expected` fields.

## File templates and TODO markers

Add file-specific guidance to `.ollama-review.yaml`:

```yaml
fileTemplates:
  - pattern: "**/*.sql"
    prompt: "Review migrations for rollback safety and locking."
  - pattern: "**/*.tsx"
    prompt: "Review React components for accessibility and hooks."
```

The **TODO Finder** surfaces `TODO`, `FIXME`, `HACK`, and `XXX` markers in added lines as low/medium findings. Disable it with `todoFinder.enabled` or customize `todoFinder.markers`.

## CI gate

The CLI now emits structured JSON, SARIF, GitHub annotations, and GitLab Code Quality JSON, and supports baselines:

```sh
ollama-review --output-format sarif > review.sarif
ollama-review --baseline .ollama-review/baseline.json --fail-on-new --fail-on-severity high
ollama-review --update-baseline .ollama-review/baseline.json
```

See [CI/CD Integration](./ci-cd.md) for pipeline examples.
