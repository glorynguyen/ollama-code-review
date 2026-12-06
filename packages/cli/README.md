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
