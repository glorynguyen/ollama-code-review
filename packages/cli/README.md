# Ollama Code Review CLI

The headless CLI runs AI-powered reviews in CI/CD pipelines.

## Quick start

Requires Node.js 18 or newer and a configured provider. The default provider is Ollama.

```sh
npm install -g @ollama-code-review/cli

# Review the diff from origin/main (replace with your base branch)
git diff origin/main...HEAD > /tmp/pr.diff
ollama-review --diff-file /tmp/pr.diff --fail-on-severity high

# Or pipe the diff directly
git diff origin/main...HEAD | ollama-review --fail-on-severity high
```

The CLI reads `--diff-file`, piped stdin, `--diff-base`, and local git diff in that order. Lockfiles, build output, minified assets, and binary files are left out of the prompt. Other files are kept whole until `--max-diff-length` (default 50000 characters); a file that does not fit is dropped instead of cut in the middle of a hunk. Set `OCR_PROVIDER` and `OCR_MODEL` to change the defaults, or use the provider environment variables below.

See the [CI/CD integration guide](https://ollama-code-review.netlify.app/docs/features/ci-cd) for pipeline examples and the animated review flow.

## Development

This package uses npm and its own committed `package-lock.json`. From the repository root:

```sh
npm ci --prefix packages/cli
npm run build --prefix packages/cli
```

The CLI requires Node.js 18 or newer. For usage and options, run `npm exec --prefix packages/cli -- ollama-review --help` after building, or install the published package with `npm install -g @ollama-code-review/cli`.

## Providers and configuration

The CLI supports `ollama`, `claude`, `gemini`, `mistral`, `glm`, `minimax`, and `openai-compatible`.

| Provider | Environment variables |
|----------|-----------------------|
| Ollama | `OCR_OLLAMA_ENDPOINT` (optional) |
| Claude (Anthropic) | `ANTHROPIC_API_KEY` |
| Gemini | `GEMINI_API_KEY` |
| Mistral | `MISTRAL_API_KEY` |
| GLM | `GLM_API_KEY` |
| MiniMax | `MINIMAX_API_KEY` |
| OpenAI-compatible | `OCR_OPENAI_COMPATIBLE_ENDPOINT`, `OCR_OPENAI_COMPATIBLE_MODEL`, and optionally `OCR_OPENAI_COMPATIBLE_API_KEY` |

Use `OCR_PROVIDER` and `OCR_MODEL` to set the provider and model without CLI flags.

## Structured outputs and baselines

```sh
# SARIF for GitHub code scanning
ollama-review --output-format sarif --output-file review.sarif

# GitHub Actions annotations
ollama-review --output-format github

# GitLab Code Quality
ollama-review --output-format gitlab --output-file gl-code-quality-report.json

# Baseline existing debt
ollama-review --update-baseline .ollama-review/baseline.json
ollama-review --baseline .ollama-review/baseline.json --fail-on-new --fail-on-severity high
```

JSON output includes a structured `findings` array with severity, file, line, category, fingerprint, and suggestion fields.

## CI remediation adapter

The `ollama-review-ci-remediate` command is a client for the agent HTTP host in the VS Code extension. Start the host with its authenticated loopback HTTP API and write tools enabled, then set `OCR_MCP_TOKEN` to that host's token:

```sh
ollama-review-ci-remediate --sarif review.sarif --workspace .

# Or run from this repository
npm --prefix packages/cli run ci:remediate -- --sarif review.sarif --workspace .

# Retry an eligible failed job instead of creating from SARIF
ollama-review-ci-remediate --retry-job job-1 --workspace .
```

The adapter reads the SARIF file, creates remediation jobs, polls their status, and prints the Markdown CI summary with separate pre-apply Verification and Post-apply columns. The JSON summary includes `postApplyVerificationPassed` and `postApplyVerificationFailed` counts plus read-only `feedback` recommendations, recovery metrics, and retry linkage. Feedback groups job history by finding, classifies failure stages, recommends `retry_with_approval` only for a pre-apply verification failure before two attempts are recorded, and uses `manual_review` for a second failed attempt or post-apply/runtime failures. `--retry-job <id>` replaces `--sarif` and explicitly creates one bounded retry with `retryOf` and `attempt`; it is limited to the latest CI pre-apply verification failure and still requires verification and host approval before apply. It accepts only literal HTTP endpoints on `127.0.0.1` (the default is `http://127.0.0.1:19840`); it does not use proxy environment variables. Use `--no-wait` to print the current status without polling, `--json` for a JSON summary without generated fix content, `--include-notes` to include SARIF notes, and `--timeout`/`--poll-interval` to tune polling.

Exit code `0` means all jobs applied or there were no actionable findings. Exit code `1` means approval is still required, polling timed out, remediation was unsuccessful, or post-apply verification failed. Exit code `2` indicates input, authentication, or transport errors. The adapter never automatically creates retries, approves jobs, applies edits, pushes commits, deploys, posts PR comments, or independently reruns verification; feedback output is recommendation-only and retry requires an explicit `--retry-job` request. The host requires explicit approval before applying a fix and performs post-apply verification in a fresh candidate copy without automatically rolling back a failed result.

## Agent Review Handoff

Use the `handoff` output format to give a coding agent structured review results instead of parsing markdown:

```sh
ollama-review --diff-file changes.diff --output-format handoff --output-file handoff.json

# Optionally specify the verification command included in the handoff
ollama-review --diff-file changes.diff --output-format handoff --verify-command "npm run test:unit"
```

Each finding includes its fingerprint, severity, message, diff evidence, file/line anchor, and suggested patch when available. The top-level `verification` object contains the selected command and all detected commands. If `--verify-command` is omitted, the CLI looks for `typecheck`, `check-types`, `lint`, `test:unit`, or `test` scripts in `package.json` and uses the detected package manager. The handoff does not execute these commands; the agent decides when and how to run them. The VS Code extension and MCP server emit the same schema through the **Export Agent Review Handoff** command and the `get_agent_review_handoff` tool.

## Live review benchmark (opt-in)

The live benchmark reuses this package's provider clients and labeled cases. It is intentionally separate from CI; the deterministic `benchmark:quality` check remains the CI gate.

```sh
# Run a live benchmark (provider credentials/endpoint required)
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama

# Create a baseline for the current model/provider/prompt version
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --update-baseline benchmark/baselines/your-model.json

# Compare with a baseline and fail when quality regresses
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --baseline benchmark/baselines/your-model.json --fail-on-regression

# Machine-readable output
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --json
```

Use `--prompt-file` when benchmarking a custom prompt; the baseline metadata includes the model, provider, and a SHA-256 hash of the prompt contents as the prompt version. Live requests can incur provider costs, so run them only intentionally. The root command `yarn run benchmark:live -- --model your-model` delegates to this package.

## Benchmark history and schedule planning

Use a history file to retain the latest 50 reports and automatically select the most recent baseline with matching model, provider, and prompt version:

```sh
# Append a report to history
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --update-history benchmark/history.json

# Compare with the latest matching history baseline and append the new report
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --history benchmark/history.json --update-history benchmark/history.json --fail-on-regression
```

Preview a schedule manifest without calling any provider. `ci-templates/benchmark-schedule.example.json` is a disabled starting point:

```sh
cp ci-templates/benchmark-schedule.example.json benchmark/schedule.json
npm --prefix packages/cli run benchmark:schedule -- --schedule benchmark/schedule.json
```

The schedule planner reports `due`, `nextRunAt`, and targets. It does not execute benchmarks or write history. `ci-templates/github-actions-benchmark.yml` is a disabled CI template: its job requires `ENABLE_LIVE_BENCHMARK=true`, and its cron schedule is commented out. Enable it only after explicitly approving provider costs and configuring the required secrets.
