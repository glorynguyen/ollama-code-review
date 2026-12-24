# Repository Guidelines

## Project Structure & Module Organization

This repository contains a TypeScript VS Code extension for AI-assisted code review. Core extension code lives in `src/`, with modules such as `src/autoReview/`, `src/context/`, and `src/rag/`. The extension entry is `src/extension.ts` and outputs to `dist/`. Command registration is split into focused modules under `src/commands/`; use `CommandContext` for shared extension services and keep `src/commands/index.ts` as the composition root. The headless CLI is in `packages/cli/src/`. The companion Chrome extension is in `chrome-extension/`, with build output in `chrome-extension/dist/`. Static assets are split between `images/` for documentation screenshots, `media/` for webview assets, and `ci-templates/` for pipeline examples. Roadmap and architecture notes live under `docs/`.

Provider code is split by responsibility: `src/commands/providerClients.ts` is the public compatibility barrel (plus `checkActiveModels()`), while `providerMetrics.ts`, `providerModelUtils.ts`, `cloudProviderClients.ts`, `chatClients.ts`, and `streamingClients.ts` contain the implementations. The `src/providers/` directory contains the `ModelProvider` registry and provider classes.

Webview behavior stays in `src/setupGuide.ts`, `src/release/releaseWebviewPanel.ts`, `src/chat/sidebarProvider.ts`, and `src/reviewProvider.ts`; their large HTML templates live in `src/setupGuideHtml.ts`, `src/release/releaseWebviewHtml.ts`, `src/chat/sidebarHtml.ts`, and `src/reviewPanelHtml.ts`.

`src/core/` contains VS Code-independent review domain logic for finding identity, verification command resolution, Agent Handoff, and verified agent loops. `src/agentHandoff.ts` and `packages/cli/src/handoff.ts` are runtime adapters that consume the shared core.

`src/core/agentLoop.ts` requires verification and approval before an apply callback. When the host supplies `verifyAppliedFix`, it also verifies the applied result and records separate post-apply evidence; an explicit post-apply failure produces `post_apply_verification_failed` without rolling back the edit. `src/agent/verifiedFixLoop.ts` adapts the existing verification runner to a caller-provided `candidateWorkspaceRoot`; it does not apply changes itself.

`src/core/agentJobs.ts` provides the verified job lifecycle with explicit approve, deny, and cancel operations, plus an optional `AgentJobStore` for terminal-only persistence. `src/agent/persistence.ts` provides file-backed terminal job and evaluation-run storage; generated fix content is omitted and active or `approval_required` jobs are not restored. `src/agent/jobRuntime.ts` injects host generate/apply callbacks into that lifecycle and reuses the verification adapter. `src/agent/vsCodeJobRuntime.ts` is the production VS Code adapter: it generates without editing the source, verifies in a bounded temporary copy from `src/agent/candidateWorkspace.ts`, applies a VS Code edit only after verification and explicit approval, and optionally verifies the already-applied source again in a fresh candidate copy. The extension composition root injects this manager into MCP. `src/mcp/jobHttpApi.ts` remains an opt-in loopback-only HTTP transport requiring a token; `src/mcp/tools/jobTools.ts` exposes MCP job tools, with lifecycle mutations gated by `mcp.allowWriteTools`.

`src/core/ciRemediation.ts` converts actionable SARIF error/warning results into workspace-relative agent findings with stable IDs and duplicate/path filtering. `src/agent/ciRemediation.ts` caps creation at five jobs by default (20 maximum) and loads status for selected job IDs. `src/core/ciRemediationStatus.ts` aggregates lifecycle, pre-apply verification, and post-apply verification counts and renders a Markdown CI summary. `src/core/ciRemediationFeedback.ts` provides read-only feedback analysis over job history for the selected finding IDs: it classifies failure stages, recommends `retry_with_approval` only for a pre-apply verification failure with fewer than two attempts, uses `manual_review` for a second failed attempt or post-apply/runtime failures, and computes recovery from a later applied job. `AgentJobManager.retryJob` explicitly creates one linked retry with `retryOf`/`attempt`, only for the latest CI `verification_failed` job, no active/later job or existing retry, and a maximum of two attempts. It passes only previous job ID/status/attempt to generation, never generated fix content or raw verification output, and reuses verification plus explicit approval before apply. The MCP `create_ci_remediation_jobs`, write-gated `retry_agent_job`, and read-only `get_ci_remediation_status` tools, plus authenticated `POST /api/agent/ci-remediation`, `POST /api/agent/ci-remediation/status`, and `POST /api/agent/jobs/:id/retry` routes, reuse the existing verified job manager. The CLI supports `--retry-job <id>` instead of `--sarif`; no path automatically applies, rolls back, pushes, deploys, or posts comments.

`src/core/observability.ts` computes agent-job lifecycle metrics and weighted evaluation metrics from benchmark summaries. `src/analytics/observabilityHtml.ts` renders the transport-independent HTML dashboard. The HTTP adapter exposes authenticated `GET /api/agent/observability` JSON and `GET /api/agent/observability/dashboard` HTML routes; MCP exposes the read-only `get_agent_observability` tool. Evaluation runs are supplied by the host through `getEvaluationRuns`; when `agentPersistence.enabled` is true, the VS Code composition root supplies runs loaded from `AgentFileStore`.

`src/analytics/trendAlerts.ts` computes rolling same-repo/branch baselines from previous review scores, excluding the current review and requiring at least two prior samples by default. It alerts only when the raw-average score drop is strictly greater than `trendAlerts.dropPercent` (default 20%). `src/analytics/trendAlertService.ts` shows local VS Code warnings after scores are stored, and `src/analytics/dashboard.ts` renders the 7-day inline-SVG sparkline. Slack/Teams notifications in `src/notifications/index.ts` require `trendAlerts.externalNotifications: true` plus configured webhooks and contain only aggregate repo/branch, score, drop, window, and sample-count evidence—never review text, findings, diffs, fixes, or raw verification output.

`src/core/regressionTriage.ts` builds read-only agentic triage plans from bounded CI feedback and optional aggregate trend evidence. `src/agent/regressionTriage.ts` selects finding history through `AgentJobManager`; `src/mcp/tools/regressionTriageTools.ts` registers `get_regression_triage`, and `src/mcp/jobHttpApi.ts` provides authenticated `POST /api/agent/regression-triage`. Plans contain hypotheses and recommended actions but never review text, findings, diffs, generated fixes, or raw verification output. The planner does not call AI, execute commands, or change files; `retry_with_approval` only recommends the existing write-gated retry tool and requires explicit approval.

`src/core/testFirstLoop.ts` implements opt-in test-first remediation: generate/scan a regression test, require a failing pre-fix candidate run, generate and verify a fix, require a passing post-fix run, then request approval before source and test apply. `src/agent/vsCodeJobRuntime.ts` stages test files only in disposable candidates with stale-content checks and writes approved test changes afterward. `create_test_first_job` is write-gated through MCP, with authenticated `POST /api/agent/test-first`; duplicate active jobs and ordinary retries of test-first CI jobs are blocked, and persisted `testFirst` evidence contains metadata only, never test code or raw test output.

`src/core/reviewFeedbackOptimizer.ts` builds read-only review feedback optimization plans from bounded aggregate lifecycle, benchmark, and CI signals. It applies minimum-sample thresholds, caps recommendations, and requires benchmark or manual-review validation before any profile/prompt/skill/model change. `src/mcp/tools/reviewFeedbackOptimizerTools.ts` registers `optimize_review_feedback`; `src/mcp/jobHttpApi.ts` provides authenticated `POST /api/agent/review-feedback`. Adapters convert existing stores to aggregate signals without retaining raw review, finding, diff, benchmark-case, or verification content; the planner never mutates configuration.

`src/core/reviewChangeSimulator.ts` builds read-only what-if simulations from a baseline and bounded candidate aggregate benchmark signals. It compares recall, false-positive rate, anchor accuracy, and average score; requires at least three cases and three expected findings for both sides; promotes only candidates with a score gain of at least 0.05 and no material quality regression; and routes insufficient evidence or regressions to manual review. `src/mcp/tools/reviewChangeSimulatorTools.ts` registers `simulate_review_change`; `src/mcp/jobHttpApi.ts` provides authenticated `POST /api/agent/review-change-simulator`. Inputs and outputs contain target identifiers and aggregate metrics only; the simulator never mutates configuration or accepts raw review, finding, diff, benchmark-case, or verification content.

CLI benchmark history and schedule planning live in `packages/cli/src/benchmarkHistory.ts` and `packages/cli/src/benchmarkSchedule.ts`. `benchmark:schedule` is a dry-run planner only; `ci-templates/github-actions-benchmark.yml` is disabled by default and must not be enabled without explicit approval for provider costs. `packages/cli/src/ciRemediation.ts` and `ciRemediationCli.ts` provide the `ollama-review-ci-remediate` client: it reads SARIF files, requires `OCR_MCP_TOKEN`, permits only literal HTTP endpoints on `127.0.0.1`, creates jobs, explicitly retries eligible failed jobs with `--retry-job`, polls status, and prints summaries without automatically approving, applying, pushing, deploying, or posting comments.

## Build, Test, and Development Commands

- `yarn run compile`: type-check and compile with `tsc`.
- `yarn run lint`: run ESLint against `src/` with warnings treated as errors.
- `yarn run format`: auto-fix ESLint formatting issues in `src/`.
- `yarn run format:check`: check formatting without modifying files.
- `yarn run build`: run `lint --fix` and compile the extension.
- `yarn run watch`: bundle `src/extension.ts` to `dist/extension.js` in watch mode.
- `yarn test`: run VS Code extension tests via `vscode-test`.
- `yarn run benchmark:quality`: run the deterministic review-quality gate; required for prompt or model changes.
- `yarn run benchmark:live`: opt-in live provider benchmark with baseline comparison; see `packages/cli/README.md` and do not run it in CI.
- `yarn run package`: create the VSIX package with a minified bundle.
- `npm --prefix ./chrome-extension run build`: build the Chrome extension.
- `npm --prefix ./packages/cli run build`: compile the CLI package.

See [CONTRIBUTING.md](CONTRIBUTING.md) for package manager ownership and locked install commands. The root extension uses Yarn; `packages/cli`, `chrome-extension`, and `docs-site` use their own npm lockfiles.

## Coding Style & Naming Conventions

Use TypeScript and keep module boundaries narrow. Follow the existing four-space indentation style in `src/`. Terminate statements with semicolons and prefer strict equality. ESLint is configured in `eslint.config.mjs` with `@typescript-eslint`; import names should be `camelCase` or `PascalCase`. Use descriptive filenames that match the module purpose, such as `secretScanner.ts`, `reviewPromptBuilder.ts`, or `dependencyRegistry.ts`.

## Testing Guidelines

Root tests run through `vscode-test`; keep extension behavior tests compatible with the VS Code test harness. Place new tests near the feature they cover or in the shared test support structure when fixtures are needed. Name test files with clear `*.test.ts` or feature-oriented names. Run `yarn test` before submitting extension changes, and at minimum run `yarn run compile` plus `yarn run lint` for TypeScript-only edits.

## Commit & Pull Request Guidelines

Recent history follows Conventional Commit style, for example `feat(test-generation): ...`, `docs(rag): ...`, and `chore(release): ...`. Use a concise subject with an optional scope. Pull requests should include a short problem statement, a summary of changes, verification commands, and screenshots or GIFs for UI/webview changes. Link related issues when available and call out changes to extension settings, commands, or packaging.

## Security & Configuration Tips

Do not commit API keys, model credentials, generated VSIX files, or private workspace data. When changing provider settings or secret scanning logic, include a manual verification path in the PR.
