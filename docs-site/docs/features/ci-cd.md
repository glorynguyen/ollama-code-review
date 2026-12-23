import AgentCicdFlow from '@site/src/components/AgentCicdFlow';
import CiRemediationFlow from '@site/src/components/CiRemediationFlow';

# CI/CD Integration

Run AI-powered code reviews headlessly in your CI/CD pipelines using the standalone `@ollama-code-review/cli` package.

<AgentCicdFlow />

## Installation

```bash
npm install -g @ollama-code-review/cli
```

## Supported providers

The CLI supports `ollama`, `claude`, `gemini`, `mistral`, `glm`, `minimax`, and `openai-compatible`.

Provider credentials and endpoints can be configured with environment variables:

| Provider | Environment variables |
|----------|-----------------------|
| Ollama | `OCR_OLLAMA_ENDPOINT` (optional) |
| Claude (Anthropic) | `ANTHROPIC_API_KEY` |
| Gemini | `GEMINI_API_KEY` |
| Mistral | `MISTRAL_API_KEY` |
| GLM | `GLM_API_KEY` |
| MiniMax | `MINIMAX_API_KEY` |
| OpenAI-compatible | `OCR_OPENAI_COMPATIBLE_ENDPOINT`, `OCR_OPENAI_COMPATIBLE_MODEL`, and optionally `OCR_OPENAI_COMPATIBLE_API_KEY` |

## Basic Usage

Save the PR diff, then review it with a supported provider and fail the pipeline on high-severity findings. Replace `main` with your base branch. For example, with Claude:

```bash
git diff origin/main...HEAD > /tmp/pr.diff
ANTHROPIC_API_KEY=sk-... ollama-review \
  --provider claude \
  --model claude-3-7-sonnet \
  --profile security \
  --fail-on-severity high \
  --diff-file /tmp/pr.diff
```

## Structured outputs and baselines

The CLI can emit machine-readable results for code scanning and dashboards:

```sh
# SARIF for GitHub code scanning / SARIF viewers
ollama-review --output-format sarif --output-file review.sarif

# GitHub Actions annotations
ollama-review --output-format github

# GitLab Code Quality JSON
ollama-review --output-format gitlab --output-file gl-code-quality-report.json
```

Use a committed baseline to avoid failing on existing debt:

```sh
# Create or refresh the baseline
ollama-review --update-baseline .ollama-review/baseline.json

# Fail only on findings that are not in the baseline
ollama-review --baseline .ollama-review/baseline.json --fail-on-new --fail-on-severity high
```

JSON output includes a `findings` array with severity, file, line, category, fingerprint, and suggestion fields.

## CI remediation adapter

<CiRemediationFlow />

With the VS Code agent host running its authenticated loopback HTTP API, the standalone CLI can create and track remediation jobs from a SARIF file:

```sh
# Set OCR_MCP_TOKEN to the token configured for the host
ollama-review-ci-remediate --sarif review.sarif --workspace .
```

The default endpoint is `http://127.0.0.1:19840`; only literal HTTP endpoints on `127.0.0.1` are accepted. The adapter polls `jobIds` and prints the CI Markdown summary with separate pre-apply and post-apply verification results. Use `--no-wait` for a single status check, `--json` for JSON output without generated fix content (including post-apply counts and read-only `feedback` recommendations), or `--include-notes` to include SARIF notes. Feedback analysis groups job history by `finding.id` (including persisted terminal history when enabled), classifies the latest failure stage, and recommends `retry_with_approval` only for a pre-apply verification failure when fewer than two attempts are recorded; a second failed attempt and post-apply or runtime failures use `manual_review`. Its recovery metric counts findings with a later applied job after an earlier unsuccessful job.

To execute an eligible retry, replace `--sarif` with the failed job ID:

```sh
ollama-review-ci-remediate --retry-job job-1 --workspace .
```

The retry creates one new linked job with `retryOf` and `attempt`, limited to two attempts and only for the latest CI pre-apply verification failure. It runs the same verification and explicit approval flow before apply, followed by optional post-apply verification in a fresh candidate copy. The adapter never automatically creates retries, approves jobs, applies edits, pushes, deploys, posts comments, or independently reruns verification; an explicit `--retry-job` request is required, and the host performs post-apply verification without automatic rollback. See [Review Loop & Quality Gates](./review-loop.md#ci-remediation-from-sarif) for the HTTP/MCP contract.

## Live benchmark history and schedule planning

The standalone CLI can retain the latest 50 live benchmark reports and select the latest baseline matching the model, provider, and prompt version:

```sh
# Append a report to history
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --update-history benchmark/history.json

# Compare with the latest matching history baseline and append the new report
npm --prefix packages/cli run benchmark:live -- --model your-model --provider ollama --history benchmark/history.json --update-history benchmark/history.json --fail-on-regression
```

Preview a schedule manifest without calling any provider:

```sh
cp ci-templates/benchmark-schedule.example.json benchmark/schedule.json
npm --prefix packages/cli run benchmark:schedule -- --schedule benchmark/schedule.json
```

The schedule planner reports `due`, `nextRunAt`, and independent targets for each model. It is a dry-run only. `ci-templates/github-actions-benchmark.yml` is disabled by default: its job requires `ENABLE_LIVE_BENCHMARK=true`, and its cron block must remain commented until provider costs and secrets are explicitly approved.

## GitHub Actions Example

```yaml
name: AI Code Review
on: [pull_request]
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: npm install -g @ollama-code-review/cli
      - name: AI Code Review
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          git diff origin/${{ github.base_ref }}...HEAD > /tmp/pr.diff
          ollama-review \
            --provider claude \
            --post-to-github \
            --diff-file /tmp/pr.diff
```

See the `ci-templates/` folder in the repository for more examples.
