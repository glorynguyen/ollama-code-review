# Ollama Code Review CLI

The headless CLI runs AI-powered reviews in CI/CD pipelines.

## Development

This package uses npm and its own committed `package-lock.json`. From the repository root:

```sh
npm ci --prefix packages/cli
npm run build --prefix packages/cli
```

The CLI requires Node.js 18 or newer. For usage and options, run `npm exec --prefix packages/cli -- ollama-review --help` after building, or install the published package with `npm install -g @ollama-code-review/cli`.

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
