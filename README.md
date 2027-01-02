# Ollama Code Review

[![VS Marketplace Version](https://img.shields.io/visual-studio-marketplace/v/VinhNguyen-Vincent.ollama-code-review?style=for-the-badge&label=VS%20Marketplace&color=007ACC&logo=visual-studio-code&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=VinhNguyen-Vincent.ollama-code-review)
[![VS Marketplace Installs](https://img.shields.io/visual-studio-marketplace/i/VinhNguyen-Vincent.ollama-code-review?style=for-the-badge&label=Installs&color=4B9CD3&logo=visual-studio-code&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=VinhNguyen-Vincent.ollama-code-review)
[![GitHub Release](https://img.shields.io/github/v/release/glorynguyen/ollama-code-review?style=for-the-badge&logo=github&logoColor=white)](https://github.com/glorynguyen/ollama-code-review/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/glorynguyen/ollama-code-review/release.yml?style=for-the-badge&label=Build&logo=github-actions&logoColor=white)](https://github.com/glorynguyen/ollama-code-review/actions/workflows/release.yml)
[![Code Coverage](https://img.shields.io/codecov/c/github/glorynguyen/ollama-code-review?style=for-the-badge&label=Coverage&logo=codecov&logoColor=white)](https://codecov.io/gh/glorynguyen/ollama-code-review)
[![Known Vulnerabilities](https://snyk.io/test/github/glorynguyen/ollama-code-review/badge.svg?targetFile=package.json)](https://snyk.io/test/github/glorynguyen/ollama-code-review?targetFile=package.json)
[![License: MIT](https://img.shields.io/github/license/glorynguyen/ollama-code-review?style=for-the-badge&color=yellow)](https://github.com/glorynguyen/ollama-code-review/blob/main/LICENSE.md)
[![GitHub Stars](https://img.shields.io/github/stars/glorynguyen/ollama-code-review?style=for-the-badge&logo=github&logoColor=white)](https://github.com/glorynguyen/ollama-code-review/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/glorynguyen/ollama-code-review?style=for-the-badge&logo=github&logoColor=white)](https://github.com/glorynguyen/ollama-code-review/forks)
[![GitHub Issues](https://img.shields.io/github/issues/glorynguyen/ollama-code-review?style=for-the-badge&logo=github&logoColor=white)](https://github.com/glorynguyen/ollama-code-review/issues)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![VS Code Engine](https://img.shields.io/badge/VS%20Code-1.102%2B-007ACC?style=for-the-badge&logo=visual-studio-code&logoColor=white)](https://code.visualstudio.com/)
[![Documentation](https://img.shields.io/badge/Docs-Netlify-00C7B7?style=for-the-badge&logo=netlify&logoColor=white)](https://ollama-code-review.netlify.app/)

> **Minimum VS Code version:** `1.102.0` — [Download the latest VS Code](https://code.visualstudio.com/)
>
> **Full documentation:** [ollama-code-review.netlify.app](https://ollama-code-review.netlify.app/)

Get lightning-fast, expert code reviews and AI-generated commit messages directly in your editor using local Ollama models, cloud AI providers like **Claude (Anthropic)**, **Gemini (Google AI)**, **Mistral AI**, **MiniMax**, **GLM (Z.AI)**, and **Hugging Face**, or **any OpenAI-compatible server** such as LM Studio, vLLM, LocalAI, Groq, and OpenRouter. This extension analyzes your code changes before you commit, helping you catch bugs, improve code quality, and write consistent, informative commit messages.

It leverages the power of local large language models to provide feedback on:
- Potential bugs and logical errors
- Performance optimizations
- Security vulnerabilities
- Adherence to best practices
- Code readability and maintainability

---

## What's New

- **Verified Fix Loop** — run typecheck/lint/tests after an AI fix and keep the finding open when checks fail.
- **Finding Lifecycle** — stable fingerprints with new/recurring/resolved states, dismiss reasons, and accepted-risk suppressions.
- **CI Review Gate 2.0** — structured JSON, SARIF, GitHub annotations, GitLab Code Quality, and baseline-aware fail-on-new.
- **Adaptive Review Planner** — score the diff locally and recommend a risk level, profile, and review depth.
- **Supply Chain 2.0** — fixed-version guidance, license policy findings, and CycloneDX SBOM export.
- **Review Quality Lab** — compare models on labeled cases with recall, false-positive, and anchor-accuracy metrics.
- **Review Trend Alerts** — rolling 7-day baselines, greater-than-threshold regression warnings, and an Analytics Dashboard sparkline.
- **Agentic Regression Triage** — read-only trend + CI planning with root-cause hypotheses, bounded recommendations, and MCP/authenticated HTTP adapters.
- **Test-first Agentic Remediation** — red/green regression tests in disposable candidates with approval-gated source and test-file apply.
- **Agentic Review Feedback Optimizer** — read-only lifecycle, benchmark, and CI feedback analysis with prioritized configuration recommendations and validation gates.
- **Agentic Review Change Simulator** — read-only baseline/candidate what-if analysis with ranked promote, keep, and manual-review decisions plus validation gates.
- **Agentic Review Rollout Planner** — read-only dry-run canary planning with sample size, schedule, rollback thresholds, and explicit approval gates.
- **Agentic Knowledge Steward** — read-only knowledge/rule recommendations from aggregate review evidence with deduplication and approval/validation gates.
- **Agentic Review Loop Orchestrator** — read-only multi-stage planning with dependency gates and explicit approval boundaries.
- **Agentic Remediation Workflow Orchestrator** — read-only CI/test-first triage, remediation, verification, and rollout-evaluation planning with stable IDs, aggregate status, and dependency gates.
- **Agentic Review Rollout Evaluator** — read-only canary outcome evaluation with stable run/job IDs, minimum sample evidence, promotion decisions, rollback thresholds, and explicit approval gates.
- **Agentic Remediation Outcome Learner** — read-only learning from bounded CI/test-first outcomes with stable IDs, recovery and verification metrics, and approval-gated retry/test-first recommendations.
- **Agentic Review Outcome Knowledge Loop** — read-only outcome-driven knowledge/rule recommendations with F-066 deduplication, benchmark/manual-review validation, and aggregate-only evidence.
- **Agentic Review Safety Governor** — read-only retry, test-first, apply, and rollout policy decisions with stable IDs, aggregate usage, dependency gates, and explicit approval boundaries.
- **Agentic Review Evidence Graph** — read-only lineage across review, remediation, verification, rollout, and knowledge with bounded nodes/edges, stable IDs, and aggregate approval status.
- **Agentic Review Decision Audit** — read-only aggregate safety/evidence decisions, approval and dependency bottlenecks, manual-review categories, and evidence summaries.
- **Agentic Remediation Playbook** — read-only bounded test-first, verification, retry, apply, and rollout-evaluation steps from aggregate outcomes with dependencies and explicit approval gates.
- **Agentic Remediation Risk Score** — read-only 0–100 ranked risk scores for findings and playbook steps with reason categories, validation, and approval metadata.
- **Agentic Remediation Portfolio Planner** — read-only dependency-aware selection of at most five remediation playbook steps with risk bands and attempt/run/job budget usage.
- **Agent Observability and Persistence** — pre-apply/post-apply verification, approval/apply metrics, provider/model evaluation grouping, and opt-in terminal job/evaluation history.
- **File-Type Templates and TODO Finder** — per-glob prompt guidance and unresolved-marker detection in added lines.

See the [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop) documentation page for setup details.

## Quick Start

### First-Time Setup Guide

On first install, the extension shows an **interactive Setup Guide** that walks you through:

1. **Installing Ollama** (or choosing cloud models instead)
2. **Pulling a recommended model** (e.g., `gemma4:31b-cloud`)
3. **Getting started** with your first review

You can reopen the guide at any time via the Command Palette: `Ollama Code Review: Open Setup Guide`.

> **Don't want to install anything locally?** Choose "Use Cloud Models" in the setup guide to skip Ollama entirely and use providers like Gemini (free tier), Claude, Mistral, or any OpenAI-compatible server.

### Requirements

You must have the following software installed and configured for this extension to work.

#### LLM Provider Setup
You do not need to install Ollama locally. You can use any of the supported cloud AI providers or an OpenAI-compatible server. Configure your preferred API key in the extension settings:

| Provider | API Key Setting | Get API Key |
|----------|----------------|-------------|
| **Gemini** (free tier) | `geminiApiKey` | [aistudio.google.com](https://aistudio.google.com/) |
| **Claude** | `claudeApiKey` | [console.anthropic.com](https://console.anthropic.com/) |
| **Mistral** | `mistralApiKey` | [console.mistral.ai](https://console.mistral.ai/) |
| **GLM** (free tier) | `glmApiKey` | [open.bigmodel.cn](https://open.bigmodel.cn/) |
| **MiniMax** | `minimaxApiKey` | [platform.minimaxi.com](https://platform.minimaxi.com/) |
| **v0** | `v0ApiKey` | [v0.dev/chat/settings/keys](https://v0.dev/chat/settings/keys) |
| **Hugging Face** | `hfApiKey` | [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens) |
| **OpenAI-Compatible** | `openaiCompatible.apiKey` | Depends on server |
| **Ollama** (Local) | N/A | [ollama.com](https://ollama.com/) |

#### General Requirements
1.  **VS Code 1.102.0 or later** — [Download](https://code.visualstudio.com/)
2.  **[Git](https://git-scm.com/)**: Git must be installed and available in your system's PATH.
3.  **VS Code Built-in Git Extension**: This extension must be enabled (it is by default).

---

## MCP Mode (External Chat Integration)

If you prefer to use your own LLM chat interface (e.g., ChatGPT, Claude.ai, or Gemini web) rather than the extension's integrated review panel:

1. Enable **MCP Mode** in your settings (`ollama-code-review.mcp.enabled = true` or via the Command Palette).
2. Run a review command (e.g., `Ollama Code Review: Review Staged Changes`).
3. The extension will automatically stop after generating the structured prompt (including diff, project context, skills, and profiles) and copy it directly to your clipboard.
4. Simply paste the content into your preferred LLM chat interface.

Additionally, the extension includes a built-in **MCP (Model Context Protocol) server**. When enabled (`ollama-code-review.mcp.enabled`), it allows external MCP-compatible tools (like Claude Code) to directly access your local workspace context (diffs, files, branches) without manual copying.

### Agent Review Handoff for VS Code and MCP

After running a review, use **Ollama Code Review: Export Agent Review Handoff** from the Command Palette or the **Agent Handoff** button in the review panel to copy schema `1.0` JSON for a coding agent. The payload includes stable finding IDs, validated file/line anchors, diff evidence, suggested patches, and suggested verification commands.

MCP clients can call the read-only `get_agent_review_handoff` tool with `review_text`, an optional `diff`, `repository_path`, and optional `verification_commands`. If `diff` is omitted, the tool uses the staged diff. The tool does not call an AI provider or execute verification commands; it only normalizes the review and returns handoff JSON.

---

## Usage

You can interact with this extension in two primary ways:

**Command Palette**: Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac), type `Ollama`, and select the desired action from the list.

![Ollama Commands in the Command Palette](images/commands.png)

## Features

**Ollama Code Review** integrates seamlessly into your Git workflow with the following commands:

### 1. Review Staged Changes
- **Command**: `Ollama Code Review: Review Staged Changes`
- Get an AI review of all your currently staged changes.
- **Quick Access**: A convenient button `$(comment-discussion)` is also available in the Source Control panel's title bar.
![Review Staged Changes Buttons](images/feature-scm-button.png)

### 2. Generate Commit Message
- **Command**: `Ollama Code Review: Generate Commit Message`
- Automatically generates a descriptive, conventional commit message based on your staged changes. The generated message is then populated directly into the Source Control input box.
- **Jira Integration**: If a Jira ticket ID is detected in your branch name (e.g., `feature/PROJ-123-login`), or configured via `ollama-code-review.projectCode`, the extension automatically includes the ticket ID in the commit message subject line according to your workspace conventions.
- **Quick Access**: A `$(sparkle)` icon is available in the Source Control panel's title bar for one-click generation.

![Review and Generate Buttons](images/generate-commit-message.png)

### 3. Suggest Code Improvements
- **Command**: `Ollama Code Review: Suggestion`
- Select any block of code in your editor, right-click, and choose this command to get an instant refactoring suggestion from Ollama. The extension presents the suggested code and an explanation in a pop-up, allowing you to apply the changes with a single click.

![Suggest Improvements](images/feature-suggestion.gif)

- Alternatively (currently only JavaScript and TypeScript are supported), you can select a block of code, click on the light bulb icon, and choose "Ollama: Suggest Refactoring"
![Suggest Improvements](images/code-action.gif)

### 4. Inline AI Code Actions
Select any code in your editor and access powerful AI-powered actions via the lightbulb menu or `Ctrl+.` (`Cmd+.` on Mac):

- **Explain Code**: Get detailed explanations of selected code displayed in a preview panel. Understand complex logic, algorithms, or unfamiliar code patterns.
- **Generate Tests**: Automatically generate unit tests for your code with framework detection (Jest, Mocha, Vitest, etc.). Preview tests before creating the test file.
- **Fix Issue**: Get AI-powered fixes for diagnostics or selected code. View changes in a diff preview before applying them with one click.
- **Add Documentation**: Generate JSDoc/TSDoc comments for functions, classes, and methods. Preview documentation before inserting it into your code.

Each action opens a dedicated preview panel where you can review the AI's output before applying changes to your code.

Supported languages: JavaScript, TypeScript, JSX, TSX, and **PHP**.

### 5. Review a Commit Range
- **Command**: `Ollama Code Review: Review Commit Changes`
- Analyze a series of commits. The extension will prompt you to select a starting commit from your history, and it will generate a review for all changes from that point up to `HEAD`.

### 6. Review Changes Between Two Branches
- **Command**: `Ollama Code Review: Review Changes Between Two Branches`
- Ideal for pull requests. Compare any two branches or git refs (like tags or commit hashes) to get a comprehensive review of the differences.

### 7. Detailed Review Output
All feedback from Ollama is displayed in a dedicated "Ollama Code Review" output channel, keeping your editor clean. The output includes a list of analyzed files, quality scores, and performance metrics.
- **Copy Review**: Click the `$(clippy)` button in the review panel to copy the full AI feedback.
- **Copy Diff**: Click the `$(copy)` button to copy the original source code diff for use in other tools.

![Code Review Output](images/feature-output-panel.png)

### 8. Agent Skills (Multi-Skill Support)
- **Command**: `Ollama Code Review: Browse Agent Skills`
- **Command**: `Ollama Code Review: Apply Skills to Review`
- **Command**: `Ollama Code Review: Clear Selected Skills`
- Enhance your code reviews by downloading specialized "skills" from GitHub (defaulting to `vercel-labs/agent-skills`).
- These skills provide the AI with specific context or specialized rules (e.g., "Performance Expert," "Security Auditor," or "Accessibility Specialist").
- **Multi-Skill Selection**: Select multiple skills simultaneously to combine their expertise in a single review. For example, apply both "Security Auditor" and "Performance Expert" skills together.
- **Workflow**:
  1. Browse the library and download skills you want to use
  2. Use "Apply Skills to Review" to select one or more skills (previously selected skills are pre-checked)
  3. Run your code review - all selected skills will be applied
  4. Use "Clear Selected Skills" to quickly deselect all skills

![Agent Skills](images/apply-skills-to-review.gif)

### 9. Review a Specific Commit
- **Command**: `Ollama Code Review: Review Commit`
- Review any historical commit. You can enter a hash, select from a list of the 50 most recent commits, or trigger it directly from the **Git Graph** extension context menu.
- **GitLens support**: Right-click a commit in GitLens commit views or GitLens Graph and choose **Review Commit** to review that exact commit. The extension reads the commit hash and repository path from the GitLens context, including multi-root workspaces.

### 10. Dynamic Model Selection & Status Bar
- **Command**: `Ollama Code Review: Select Ollama Model`
- **Quick Access**: Look for the model name (e.g., `ollama: llama3`) in the **Status Bar** at the bottom of your editor. Click it to switch models instantly.
- **Auto-Discovery**: The extension automatically fetches all models currently installed on your local Ollama instance.
- **Cloud Support**: Even if Ollama isn't running locally, you can switch to configured cloud-based models (like Gemma, Qwen, or GLM) or set a custom model name.
- **Smart Fallbacks**: If the connection to the Ollama API fails, the extension gracefully provides a list of cloud and custom options so you're never stuck.
- **⭐ Model Recommendations (F-037)**: The model picker shows a `⭐ Recommended` item at the top, scored based on the active task type, languages in the diff, and diff size.
  - **Scoring Engine**: Evaluates models based on their affinity for specific tasks (e.g., `qwen2.5-coder` for coding, `llama3` for general review) and the complexity of the diff.
  - Enable **Auto-Select** (`ollama-code-review.autoSelectModel: true`) to have the extension automatically switch to the best model before each review — no manual picking needed.

![Model Selection](images/switch-models.gif)

### 11. Claude (Anthropic) Support
Use Anthropic's powerful Claude models for code reviews:
- **Claude Sonnet 4** - Fast, capable model for everyday reviews
- **Claude Opus 4** - Most capable model for complex analysis
- **Claude 3.7 Sonnet** - Balanced performance and quality

To use Claude models:
1. Get your API key from [Anthropic Console](https://console.anthropic.com/)
2. Set your API key in settings: `ollama-code-review.claudeApiKey`
3. Select a Claude model from the status bar or command palette

### 12. GLM (Z.AI/Zhipu) Support
Use GLM models via the Z.AI (BigModel/Zhipu) API:
- **GLM-4.7 Flash** - Fast and free-tier model for code reviews

To use GLM models:
1. Get your API key from [Z.AI Open Platform](https://open.bigmodel.cn/)
2. Set your API key in settings: `ollama-code-review.glmApiKey`
3. Select `glm-4.7-flash` from the model picker

### 13. Gemini (Google AI) Support
Use Google's Gemini models via the free Google AI Studio API:
- **Gemini 2.5 Flash** - Fast model with 250 requests/day free tier (15 RPM)
- **Gemini 2.5 Pro** - More capable model with 100 requests/day free tier (5 RPM)
- Both models feature a massive 1-million-token context window

To use Gemini models:
1. Get your API key from [Google AI Studio](https://aistudio.google.com/) (no credit card required)
2. Set your API key in settings: `ollama-code-review.geminiApiKey`
3. Select `gemini-2.5-flash` or `gemini-2.5-pro` from the model picker

### 14. Mistral AI Support
Use Mistral AI's powerful models for code reviews:
- **Mistral Large** - Most capable model for complex analysis
- **Mistral Small** - Fast and efficient for everyday reviews
- **Codestral** - Specifically optimized for code generation and review

To use Mistral models:
1. Get your API key from [Mistral Console](https://console.mistral.ai/)
2. Set your API key in settings: `ollama-code-review.mistralApiKey`
3. Select `mistral-large-latest`, `mistral-small-latest`, or `codestral-latest` from the model picker

### 15. MiniMax Support
Use MiniMax's models for code reviews:
- **MiniMax M2.5** - Powerful model for code review and analysis

To use MiniMax models:
1. Get your API key from [MiniMax Platform](https://platform.minimaxi.com/)
2. Set your API key in settings: `ollama-code-review.minimaxApiKey`
3. Select `MiniMax-M2.5` from the model picker

### 16. Hugging Face Support
Use any model from the Hugging Face Inference API:
- Access thousands of open-source models
- **Smart Model Picker**: When selecting `huggingface`, a submenu appears with:
  - **Recently Used**: Your last 5 HF models for quick switching
  - **Popular Models**: Curated list of coding models (customizable)
  - **Custom**: Enter any HF model identifier manually
- This makes it easy to quickly switch models when one is busy or returns errors (401/503)

To use Hugging Face models:
1. Get your API token from [Hugging Face Settings](https://huggingface.co/settings/tokens)
2. Set your token in settings: `ollama-code-review.hfApiKey`
3. Select `huggingface` from the model picker → choose from recent, popular, or enter custom
4. (Optional) Customize the popular models list via `ollama-code-review.hfPopularModels`

**Default Popular Models:**
- `Qwen/Qwen2.5-Coder-7B-Instruct`
- `Qwen/Qwen2.5-Coder-32B-Instruct`
- `mistralai/Mistral-7B-Instruct-v0.3`
- `codellama/CodeLlama-7b-Instruct-hf`
- `bigcode/starcoder2-15b`
- `meta-llama/Llama-3.1-8B-Instruct`
- `deepseek-ai/DeepSeek-Coder-V2-Lite-Instruct`

### 17. v0 Support
Use Vercel's v0 platform for AI-powered code reviews:
- **v0-auto** - Automatic model selection (recommended)
- **v0-mini** - Fast, lightweight reviews
- **v0-pro** - Higher quality analysis
- **v0-max** - Most capable model
- **v0-max-fast** - Maximum capability with faster responses

To use v0 models:
1. Go to [v0.app/chat/settings/keys](https://v0.app/chat/settings/keys) and create an API key
2. Set your API key in VS Code settings: `ollama-code-review.v0ApiKey`
3. Select any `v0-*` model from the model picker (e.g., `v0-auto`)

> **Note:** v0 is primarily designed for UI/React generation. When used for code reviews, it will provide feedback but may occasionally include component-oriented suggestions. The extension configures a system prompt to steer it toward review behavior.

### 18. OpenAI-Compatible Server Support
Use any server that exposes an OpenAI-compatible `/v1/chat/completions` endpoint — no individual integration required:

| Server | Type | Default Endpoint |
|--------|------|-----------------|
| **LM Studio** | Local | `http://localhost:1234/v1` |
| **LocalAI** | Local | `http://localhost:8080/v1` |
| **vLLM** | Local | `http://localhost:8000/v1` |
| **Groq** | Cloud | `https://api.groq.com/openai/v1` |
| **OpenRouter** | Cloud | `https://openrouter.ai/api/v1` |
| **Together AI** | Cloud | `https://api.together.xyz/v1` |
| Any other OpenAI-compatible API | — | Custom URL |

**Smart Setup Picker**: When you select `openai-compatible` from the model picker, a guided flow appears:
1. Choose from popular server presets or enter a custom endpoint URL
2. Enter the model name (e.g., `lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF`, `llama3`, `gpt-4o`)
3. Settings are saved automatically — no manual JSON editing required

To use an OpenAI-compatible server:
1. Start your server (e.g., open LM Studio and load a model)
2. Select `openai-compatible` from the status bar model picker
3. Pick your server preset or enter a custom endpoint
4. Enter the model name and you're ready to go

**Optional API key**: Leave `ollama-code-review.openaiCompatible.apiKey` empty for local servers that don't require authentication (LM Studio, LocalAI, vLLM). Set it for cloud services like Groq or OpenRouter.

### 19. Custom Prompt Templates
Customize the AI prompts used for code reviews and commit message generation:
- **Review Prompt**: Override the default code review prompt with your own template
- **Commit Message Prompt**: Customize how commit messages are generated

Use variable placeholders that get replaced at runtime:
- **Review**: `${code}` (the diff), `${frameworks}` (selected frameworks), `${skills}` (active agent skills), `${profile}` (active review profile context)
- **Commit Message**: `${diff}` (staged diff), `${draftMessage}` (developer's draft)

Configure via (in order of increasing priority):
- `ollama-code-review.prompt.review` — multiline text area in Settings UI
- `ollama-code-review.prompt.commitMessage` — multiline text area in Settings UI
- `.ollama-review.yaml` at the workspace root — highest priority, overrides all other sources (see section 19)

> **Note:** If your custom review prompt omits `${skills}`, active agent skills are automatically appended. Likewise, if `${profile}` is omitted, the active review profile context is automatically appended.

### 20. Project Config File (.ollama-review.yaml)
Share consistent AI review settings across your whole team by adding a `.ollama-review.yaml` file to the root of your repository. Settings in this file override both the built-in defaults and your VS Code `settings.json`, making it easy for everyone on the team to use the same prompts, frameworks, and diff filters without individual configuration.

- **Command**: `Ollama Code Review: Reload Project Config (.ollama-review.yaml)` — manually refresh the cached config after editing the file (usually not needed, as the extension auto-detects changes).

**Example `.ollama-review.yaml`:**

```yaml
# Custom review prompt (overrides VS Code settings)
prompt:
  review: |
    Review the following code diff for our React + TypeScript project.
    Focus on type safety, React best practices, and accessibility.
    Diff:
    ${code}
  commitMessage: |
    Generate a Conventional Commits message for this diff:
    ${diff}

# Frameworks list (overrides ollama-code-review.frameworks setting)
frameworks:
  - React
  - TypeScript
  - Node.js

# Diff filter overrides
diffFilter:
  ignorePaths:
    - "**/generated/**"
  ignoreFormattingOnly: true
```

The extension automatically watches `.ollama-review.yaml` for changes (create, edit, delete) and reloads the config without requiring a VS Code restart.

### 21. Smart Diff Filtering
Reduce noise in your code reviews by filtering out irrelevant changes:
- **Ignore paths**: Skip `node_modules`, lock files, build outputs
- **Ignore patterns**: Exclude minified files, source maps, generated code
- **Large file warnings**: Get notified when files exceed a line threshold
- **Formatting-only detection**: Optionally skip files with only whitespace changes

Configure in settings under `ollama-code-review.diffFilter`.

### 22. Review Profiles & Presets
- **Command**: `Ollama Code Review: Select Review Profile`
- Focus the AI on what matters most by switching between built-in review profiles — or create your own:

**General Profiles:**

| Profile | Focus |
|---------|-------|
| **General** (default) | Balanced review across all dimensions |
| **Security** | Authentication, injection vulnerabilities, secrets exposure |
| **Performance** | Algorithmic complexity, memory leaks, caching opportunities |
| **Accessibility** | ARIA attributes, keyboard navigation, screen reader support |
| **Educational** | Explains *why* changes are good/bad — great for learning |
| **Strict** | High-severity findings only, zero tolerance for issues |

**Compliance Profiles** (appear under a "Compliance" group in the picker):

| Profile | Framework | What the AI cites |
|---------|-----------|-------------------|
| **OWASP Top 10** | OWASP Top 10 (2021) | A0x:2021 category identifiers (e.g. A03:2021 – Injection) |
| **PCI-DSS** | PCI-DSS v4 | Requirement numbers (e.g. Requirement 6.2.4) |
| **GDPR** | GDPR / CCPA | Article references (e.g. Art. 5 – Principles) |
| **HIPAA** | HIPAA Security & Privacy Rules | Section citations (e.g. § 164.312) |
| **SOC 2** | SOC 2 Type II | Trust Services Criteria IDs (e.g. CC6.1) |
| **NIST CSF** | NIST Cybersecurity Framework 2.0 | CSF functions + subcategories (e.g. PR.AC-1) |

Compliance profiles inject a framework-specific audit preamble into the prompt, so the AI ties every finding back to a specific standard identifier — making it easy to trace review comments directly to compliance requirements.

- **Status Bar**: A shield icon next to the model indicator shows the active profile. Click it to switch instantly.
- **Custom Profiles**: Define your own profiles in `ollama-code-review.customProfiles` or via the profile picker ("Create new profile...").
- **Prompt Integration**: The active profile context is injected via the `${profile}` template variable. If your custom prompt template omits `${profile}`, it is automatically appended.
- **Persistence**: The selected profile is remembered across VS Code sessions.

### 23. Export Review Results
After a review completes, use the toolbar buttons at the top of the review panel to share or save results:

- **Copy to Clipboard**: Instantly copies the raw Markdown review to your clipboard.
- **Save as Markdown**: Opens a system save dialog and writes the review as a `.md` file.
- **PR Description**: Wraps the review with a model attribution header and copies it to your clipboard — ready to paste into a Pull Request description.
- **Create GitHub Gist**: Posts a private Gist containing the review. Requires a GitHub Personal Access Token with the `gist` scope configured in settings (`ollama-code-review.github.gistToken`). After creation you can open the Gist in your browser or copy its URL.
- **✨ Commit Msg**: Generate a conventional commit message from your currently staged changes directly from the review panel — no need to switch to the Source Control panel.
- **💬 Discuss**: Open the current review in the [Persistent AI Review Chat Sidebar](#43-persistent-ai-review-chat-sidebar) to continue the conversation with multi-turn follow-up questions.
- **Copy Diff**: Copies the original git diff that was analyzed to your clipboard. This is perfect for pasting into other LLM chats (like ChatGPT or Claude) if you want to provide the exact code context manually.
- **🧠 Copy Prompt**: Copies the exact prompt that was sent to the AI — including the full diff, active skills, selected profile, and context sections. Useful for debugging review quality, sharing reproducible prompts, or pasting into external AI tools.

### 24. GitHub PR Integration
Review GitHub Pull Requests directly from VS Code and post AI-generated reviews as PR comments:

- **Command**: `Ollama Code Review: Review GitHub PR`
  - Enter a PR URL (e.g., `https://github.com/owner/repo/pull/123`), a shorthand like `#123` or `owner/repo#123`, or a PR number (requires the repo to be open in your workspace).
  - Fetches the PR diff from GitHub and runs it through the selected AI model.
  - The review opens in the standard review panel with full chat and export support.

- **Command**: `Ollama Code Review: Post Review to GitHub PR`
  - After reviewing, post the AI output directly to the PR as a GitHub comment.
  - Choose between three comment styles via the `ollama-code-review.github.commentStyle` setting:
    - **`summary`** _(default)_ — One top-level PR comment with the full review.
    - **`inline`** — Attempts to place comments on specific changed lines.
    - **`both`** — Posts a summary comment and inline comments.

**GitHub Authentication** — The extension tries to authenticate in this order:
1. `gh` CLI (if installed and authenticated via `gh auth login`)
2. VS Code built-in GitHub session (sign in via VS Code accounts menu)
3. Stored `ollama-code-review.github.token` setting (Personal Access Token)

To configure via token:
1. Get a GitHub Personal Access Token with the **`repo`** scope from [github.com/settings/tokens](https://github.com/settings/tokens)
2. Set your token in settings: `ollama-code-review.github.token`
3. (Optional) Configure `ollama-code-review.github.commentStyle` to control how reviews are posted

> **Note:** `ollama-code-review.github.gistToken` is used for creating Gists; if not set, the extension falls back to `ollama-code-review.github.token` for Gist creation as well.

### 25. GitLab MR Integration
Review GitLab Merge Requests directly from VS Code and post AI-generated reviews as MR comments:

- **Command**: `Ollama Code Review: Review GitLab MR`
  - Enter an MR URL (e.g., `https://gitlab.com/owner/repo/-/merge_requests/123`), a shorthand like `!123` or `owner/repo!123`.
  - Fetches the MR diff from the GitLab API and runs it through the selected AI model.
  - The review opens in the standard review panel with full chat and export support.

- **Command**: `Ollama Code Review: Post Review to GitLab MR`
  - After reviewing, post the AI output directly to the MR as a GitLab note (comment).

**GitLab Authentication** — The extension tries to authenticate in this order:
1. `glab` CLI (if installed and authenticated via `glab auth login`)
2. Stored `ollama-code-review.gitlab.token` setting (Personal Access Token)

To configure via token:
1. Get a GitLab Personal Access Token with the **`api`** scope from your GitLab instance (**Settings > Access Tokens**)
2. Set your token in settings: `ollama-code-review.gitlab.token`
3. (Optional) Set `ollama-code-review.gitlab.baseUrl` for self-hosted GitLab (default: `https://gitlab.com`)

> **Self-Hosted GitLab**: The extension fully supports self-hosted GitLab instances. Set `gitlab.baseUrl` to your instance URL (e.g., `https://gitlab.mycompany.com`).

### 26. Bitbucket PR Integration
Review Bitbucket Pull Requests directly from VS Code and post AI-generated reviews as PR comments:

- **Command**: `Ollama Code Review: Review Bitbucket PR`
  - Enter a PR URL (e.g., `https://bitbucket.org/workspace/repo/pull-requests/123`), a shorthand like `#123` or `workspace/repo#123`.
  - Fetches the PR diff from the Bitbucket API and runs it through the selected AI model.
  - The review opens in the standard review panel with full chat and export support.

- **Command**: `Ollama Code Review: Post Review to Bitbucket PR`
  - After reviewing, post the AI output directly to the PR as a Bitbucket comment.

**Bitbucket Authentication** — Uses App Passwords for Bitbucket Cloud API access:
1. Create an App Password at **Bitbucket > Personal settings > App passwords** with `Pullrequests: Read` and `Pullrequests: Write` scopes
2. Set your username in settings: `ollama-code-review.bitbucket.username`
3. Set your App Password in settings: `ollama-code-review.bitbucket.appPassword`

> **Platform Auto-Detection**: When your workspace has a git remote pointing to GitLab or Bitbucket, the extension automatically offers to list open MRs/PRs from that platform.

### 27. Pre-Commit Guard
Automatically review staged changes with AI before every commit to catch issues before they enter your history.

- **Command**: `Ollama Code Review: Toggle Pre-Commit Guard` — install or uninstall the pre-commit hook for the current repository. A shield icon in the status bar shows `Guard ON` / `Guard OFF` and toggles the hook on click.
- **Command**: `Ollama Code Review: Review & Commit` — run an AI review on staged changes, then commit automatically if the findings are within your configured threshold.

**Workflow:**
1. Enable the guard via the command or status bar shield icon
2. A git pre-commit hook is installed that blocks direct `git commit` calls
3. Use **Review & Commit** to review your staged changes before committing:
   - The AI reviews the staged diff
   - Findings are assessed against the configured severity threshold
   - **Pass**: Immediately offered to commit or view the full review
   - **Block**: Findings are shown with options to "Commit Anyway", "View Review", or "Cancel"

**Settings:**
- `ollama-code-review.preCommitGuard.severityThreshold`: Block commits when findings at or above this level are found. Options: `critical`, `high` _(default)_, `medium`, `low`.
- `ollama-code-review.preCommitGuard.timeout`: AI review timeout in seconds for Review & Commit (10–300, default: `60`).

> **Safety**: The hook will not overwrite an existing non-Ollama pre-commit hook. Users can always bypass the hook with `git commit --no-verify`.

### 28. Multi-File Contextual Analysis
Give the AI richer context by automatically including related files alongside your diff. When a review runs, the extension resolves imports, discovers related test files, and bundles relevant workspace files into the prompt — so the AI understands not just what changed, but how it fits into the wider codebase.

**What gets included:**
- **Imported modules**: Relative ES6 (`import`/`export`) and CommonJS (`require`) imports from changed files are resolved to actual workspace files.
- **Test files**: Related test and spec files are discovered by naming conventions (`.test.ts`, `.spec.ts`, `__tests__/` directories, mirror test directories).
- **Type definitions**: `.d.ts` type definition files for changed TypeScript modules.

**Configuration** (under `ollama-code-review.contextGathering`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `true` | Include related files as context |
| `maxFiles` | `10` | Maximum number of context files to include |
| `includeTests` | `true` | Include related test/spec files |
| `includeTypeDefinitions` | `true` | Include `.d.ts` type definitions |

> Context gathering is non-fatal — if it fails or finds nothing, the review proceeds normally without context.

### 29. Monorepo Support
The extension features deep monorepo awareness, allowing it to resolve local packages and imports across large, multi-package workspaces (e.g., Lerna, Yarn Workspaces, pnpm, Nx).
- **Local Package Resolution**: When gathering context, the extension correctly identifies imports that point to other packages within the same monorepo, even when they appear in `node_modules`.
- **Workspace-Wide Intelligence**: Review findings and agentic steps take into account the relationships between packages, providing better context for shared utilities or internal APIs.
- **Auto-Discovery**: Support for various monorepo strategies is automatically detected based on the presence of workspace configurations.

### 30. Built-in MCP Server
The extension includes an optional **MCP (Model Context Protocol) server** that exposes local review context to MCP clients such as Claude Code without copy-pasting diffs.

- **Optional**: Disabled by default. Enable it with `ollama-code-review.mcp.enabled` or run `Ollama Code Review: Toggle MCP Server for Claude Code`.
- **Local only**: The server listens on `127.0.0.1` and defaults to port `19840`.
- **Port conflict handling**: Optionally enable `ollama-code-review.mcp.autoKillPortConflicts` to terminate an existing local listener on the configured MCP port before starting the server.
- **Read-only by default**: File write/delete tools, `set_commit_message`, and agent job lifecycle mutations are not registered unless `ollama-code-review.mcp.allowWriteTools` is explicitly enabled.
- **Browser clients require exact origins and a token**: Configure `ollama-code-review.mcp.allowedOrigins` with `chrome-extension://<extension-id>` (no wildcards), then run `Ollama Code Review: Configure MCP Security (Auth Token)`. Write-enabled servers require a token for every request.
- **Repository boundaries**: Git and file tools only access the open workspace. Semble external repositories require `ollama-code-review.mcp.allowExternalRepositories: true`.
- **Read-only MCP tools do not call AI**: Read-only tools return raw data and assembled prompts/resources only. The write-gated `create_agent_job` tool uses the configured VS Code runtime, still requires verification and explicit approval before any edit, and can verify the applied result again afterward.
- **Works alongside normal extension usage**: If MCP is disabled, the extension continues to work normally with the configured model/provider.

**Current MCP tools**
- `get_staged_diff`
- `get_commit_diff`
- `get_file_content`
- `get_branch_diff`
- `get_review_context`
- `get_review_prompt`
- `get_commit_prompt`
- `score_review`
- `parse_findings`
- `list_profiles`
- `get_config`
- `get_workspace_repos`
- `get_agent_review_handoff`
- `list_agent_jobs`
- `get_agent_job`
- `get_agent_observability`
- `get_ci_remediation_status`
- `get_regression_triage`
- `optimize_review_feedback`
- `simulate_review_change`
- `plan_review_rollout`
- `steward_review_knowledge`
- `orchestrate_review_loop`

**Write-gated agent job tools** (registered only when `mcp.allowWriteTools` is enabled):
- `create_agent_job`
- `create_ci_remediation_jobs`
- `create_test_first_job`
- `retry_agent_job`
- `approve_agent_job`
- `deny_agent_job`
- `cancel_agent_job`

The VS Code composition root injects a production agent-job runtime into MCP. `retry_agent_job` explicitly creates one linked retry for an eligible CI pre-apply verification failure, capped at two attempts, with the same verification and approval boundary. Job creation reads the finding file and generates a replacement for its `file` + `line` without editing the source or other lines; verification runs in a bounded temporary candidate workspace with `.git` and symlinks excluded. The source remains unchanged until verification passes and the caller explicitly approves the job. Generated fixes are scanned for hardcoded secrets before verification, and invalid verification timeouts use safe defaults. Apply then uses a VS Code workspace edit and aborts if the source or editor content changed. The VS Code runtime then verifies the already-applied source again in a fresh candidate copy and stores that evidence separately; an explicit post-apply failure is reported as `post_apply_verification_failed` without automatically rolling back the edit. Verification is disabled by default; enable `verification.enabled` and configure trusted commands before using write-gated jobs. The standalone HTTP adapter remains opt-in, binds to `127.0.0.1`, and requires a token for job and observability routes: `GET /api/agent/observability` returns JSON and `GET /api/agent/observability/dashboard` returns HTML. Observability includes pre-apply/post-apply verification, approval, and apply-failure metrics, plus evaluation quality grouped by provider and model. Set `ollama-code-review.agentPersistence.enabled` to `true` to persist terminal job history and successful benchmark evaluation runs in VS Code global storage; generated fix content is omitted, and active or `approval_required` jobs are not restored after a restart.

`get_regression_triage` provides a read-only agentic planning layer over CI job history and optional aggregate F-039 trend evidence. It returns root-cause hypotheses, bounded recommended actions, and a Markdown summary through MCP or authenticated `POST /api/agent/regression-triage`. It never calls AI, executes commands, or changes files; `retry_with_approval` only recommends the existing write-gated retry tool and still requires explicit approval. See the [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-regression-triage) guide for the input contract.

`create_test_first_job` is an opt-in write-gated workflow for test-first remediation. It generates a focused regression test, requires a failing pre-fix run, generates and verifies a fix, requires a passing post-fix run, and only then requests approval before applying source and test changes. Candidate workspaces are disposable; test files are not written to the real workspace before approval. The authenticated HTTP equivalent is `POST /api/agent/test-first`. Verification must be enabled with trusted commands, and test-first CI jobs cannot use the ordinary retry path. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#test-first-agentic-remediation) for the full contract.

`optimize_review_feedback` is a read-only planner over aggregate finding-lifecycle, benchmark, and CI feedback signals. It recommends profile, prompt, or model changes with evidence, priority, and required benchmark/manual-review validation; it never changes configuration or accepts raw review, finding, diff, benchmark-case, or verification content. The authenticated HTTP equivalent is `POST /api/agent/review-feedback`. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-review-feedback-optimizer) for thresholds and the approval contract.

`simulate_review_change` compares a baseline with up to 10 candidate aggregate benchmark signals and returns at most five ranked what-if simulations. Both sides need at least three cases and three expected findings. Promotion requires an average-score gain of at least `0.05`, no recall regression, and bounded false-positive/anchor-accuracy regressions; smaller gains keep the baseline, while insufficient evidence or material regressions require manual review. Inputs and outputs contain only target identifiers and aggregate metrics, never raw review, finding, diff, benchmark-case, or verification content. The authenticated HTTP equivalent is `POST /api/agent/review-change-simulator`. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-review-change-simulator) for the full contract.

`plan_review_rollout` reuses the simulator's aggregate baseline/candidate inputs and creates a dry-run canary plan only for a promotable candidate. It supports bounded sample size (3–20), canary percentage (1–50), interval/max-run schedule, and rollback thresholds for recall, false positives, average score, and anchors; defaults are 5 cases, 10% canary, 60 minutes, 3 runs, and 5% rollback rates. The authenticated HTTP equivalent is `POST /api/agent/review-rollout`. Plans never call providers, schedule work, change configuration, push, or deploy; live benchmark and rollout require explicit approval. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-review-rollout-planner) for the full contract.

`steward_review_knowledge` analyzes aggregate lifecycle, benchmark, CI, and up to 20 pattern signals, deduplicates up to 100 existing knowledge IDs, and returns at most five knowledge/rule/manual-review recommendations. False-positive patterns and repeated CI failures require manual review; recurring file-scoped patterns may produce file-scoped rule recommendations with benchmark validation. It never reads or writes knowledge YAML or rules and never changes configuration. The authenticated HTTP equivalent is `POST /api/agent/knowledge-steward`. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-knowledge-steward) for the full contract.

`orchestrate_review_loop` combines the F-063–F-066 planners into feedback, simulation, rollout, and knowledge stages. It reuses aggregate inputs, recomputes each plan, skips downstream stages when an upstream stage is `manual_review`, and returns bounded stage plans with dependency and approval metadata. It never calls providers, creates jobs, changes files or configuration, pushes, or deploys. The authenticated HTTP equivalent is `POST /api/agent/review-loop`. Remediation and test-first job execution remain in separate explicit approval flows. See [Review Loop & Quality Gates](https://ollama-code-review.netlify.app/docs/features/review-loop#agentic-review-loop-orchestrator) for the full contract.

**Current MCP resources**
- `review://scores`
- `review://config`

**Companion Chrome extension**
- See [Section 58: Chrome Extension (Companion)](#58-chrome-extension-companion---local-browser-review-f-045) for details on the browser-side companion.
- It is intentionally excluded from the VS Code extension bundle and `.vsix` package.

**Example endpoint**
```text
http://127.0.0.1:19840/mcp
```

### 31. Batch / Legacy Code Review (No Git Required)
Review any file, folder, or selected text without needing a Git diff — perfect for legacy codebases, third-party code, or files not tracked by Git.

- **Command**: `Ollama Code Review: Review File (No Git Required)` — review the currently open file or an Explorer-selected file in full.
- **Command**: `Ollama Code Review: Review Folder (No Git Required)` — review all matching files in a selected folder (configurable via glob patterns).
- **Command**: `Ollama Code Review: Review Selected Code` — review only the selected text in the active editor.

All three commands are accessible from the **Explorer context menu**, the **Editor context menu**, and the **Command Palette**.

**Configuration** (under `ollama-code-review.batch`):

| Setting | Default | Description |
|---------|---------|-------------|
| `maxFileSizeKb` | `100` | Files larger than this (KB) are truncated before review |
| `includeGlob` | `**/*.{ts,js,...}` | File types included in folder reviews |
| `excludeGlob` | `**/node_modules/**,...` | Paths excluded from folder reviews |

> Batch reviews integrate automatically with Review Quality Scoring (F-016) and Notification Integrations (F-018).

### 32. Review Quality Scoring & Trends
Track the quality of your code over time with a 0–100 score derived from AI finding counts after every review.

- **Command**: `Ollama Code Review: Show Review Quality History` — open the history panel with score trends.
- A **status bar item** shows the latest score (`$(check|warning|error) N/100`) after every review. Click it to open the history panel.

**Scoring Algorithm:**

| Finding Severity | Score Deduction |
|-----------------|----------------|
| Critical | −20 per finding |
| High | −10 per finding |
| Medium | −5 per finding |
| Low | −2 per finding |

Score is clamped between 0 and 100. Sub-scores for correctness, security, maintainability, and performance are also computed.

**History Panel** features:
- Line chart (Chart.js) showing score trends over time
- Summary cards: latest score, average, and best score
- Full sortable table of past reviews with model, profile, and branch info
- **F-039 Trend Alerts**: compare each new score with prior reviews in the same repo/branch over a rolling 7-day window, require at least two prior samples by default, and warn only when the drop is greater than the configured percentage (default: 20%). The Analytics Dashboard includes a 7-day sparkline. Local warnings are enabled by default; Slack/Teams delivery requires `trendAlerts.externalNotifications: true` and configured webhooks.

> Score history is persisted locally (up to 500 entries) — no external database required.

### 33. Notification Integrations (Slack / Teams / Discord)
Automatically post review summaries to your team communication channels after each review.

**Supported platforms:**

| Platform | Format |
|----------|--------|
| **Slack** | Block Kit message with header, source/model/profile fields, and findings summary |
| **Microsoft Teams** | MessageCard with a facts table |
| **Discord** | Embed with severity-coloured border (green ≥ 80, orange ≥ 60, red < 60) |

**Configuration** (under `ollama-code-review.notifications`):

| Setting | Default | Description |
|---------|---------|-------------|
| `slack.webhookUrl` | `""` | Slack incoming webhook URL |
| `teams.webhookUrl` | `""` | Microsoft Teams incoming webhook URL |
| `discord.webhookUrl` | `""` | Discord webhook URL |
| `triggerOn` | `["critical","high"]` | Severity levels that trigger a notification; empty array = always notify |

**Setup:**
1. Create an incoming webhook for your platform (Slack: *App Directory → Incoming Webhooks*, Teams: *Channel → Connectors*, Discord: *Channel Settings → Integrations → Webhooks*)
2. Paste the webhook URL into the corresponding setting
3. Optionally adjust `triggerOn` to control which severity levels trigger notifications

> Notification failures are logged to the output channel but never interrupt the review flow.

F-039 trend alerts are separate from these routine summaries. They use aggregate score evidence only and require the separate `trendAlerts.externalNotifications: true` opt-in before Slack/Teams delivery; Discord is not used for trend alerts.

### 34. Agentic Multi-Step Reviews
Go beyond single-pass reviews with a 5-step AI pipeline that analyses context, detects codebase patterns, and self-critiques its own findings.

- **Command**: `Ollama Code Review: Agentic Multi-Step Review`
- **Quick Access**: Available in the Source Control panel's title bar alongside the regular review button.

**Pipeline Steps:**

| Step | Name | Type | What it does |
|------|------|------|-------------|
| 1 | **Analyze Diff** | Local | Parses changed files, classifies them (source/test/config/docs), counts lines, infers change types (feature, bugfix, refactor) |
| 2 | **Gather Context** | Local + I/O | Resolves imports, discovers related tests and type definitions, detects workspace patterns (TypeScript strict mode, ESLint config, test framework) |
| 3 | **Pattern Analysis** | AI | Identifies codebase conventions — naming, imports, error handling, testing patterns |
| 4 | **Deep Review** | AI | Comprehensive review covering security, bugs, performance, and maintainability with full context from steps 1–3 |
| 5 | **Synthesis** | AI | Self-critique pass: removes false positives, prioritises findings, consolidates duplicates, adds executive summary |

**Configuration** (under `ollama-code-review.agentMode`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `false` | Enable multi-step agentic reviews |
| `maxContextFiles` | `10` | Maximum context files to resolve in step 2 |
| `includeTests` | `true` | Include test files in context gathering |
| `includeTypes` | `true` | Include `.d.ts` type definitions in context |
| `selfCritique` | `true` | Run self-critique in step 5 to remove false positives |

**Key features:**
- Progress is reported at each step via VS Code notifications
- Cancellable at any point between steps
- Graceful fallback: if non-critical steps fail, the pipeline continues
- Integrates with review profiles, agent skills, quality scoring, and notifications
- Results display in the same review panel with full chat and export support

### 35. Architecture Diagram Generation (Mermaid)
Generate visual architecture diagrams from your code changes using Mermaid.js — rendered directly in the review panel.

- **Command**: `Ollama Code Review: Generate Architecture Diagram (Mermaid)`
- **Quick Access**: Click the **📊 Diagram** button in the review panel toolbar after any review.

**Supported diagram types** (automatically selected by the AI):

| Type | When used |
|------|-----------|
| **Class Diagram** | Classes, interfaces, type relationships |
| **Flowchart** | Function call chains, control flow, module dependencies |
| **Sequence Diagram** | API calls, async patterns, request/response flows |
| **Dependency Graph** | Import/module relationships between changed files |

**Features:**
- Diagrams render live in the review panel using the Mermaid.js CDN
- **Copy Source** button to copy raw Mermaid code for use in docs or PRs
- Works from the current review diff or staged changes
- Graceful fallback: invalid Mermaid syntax shows raw source with error message
- Separate AI call — does not slow down the main review

### 36. Review Analytics Dashboard
Get a comprehensive, visual overview of your review history with the analytics dashboard.

- **Command**: `Ollama Code Review: Show Review Analytics Dashboard`

**Dashboard components:**

| Component | Type | Description |
|-----------|------|-------------|
| **Summary cards** | Grid | Total reviews, average score, best score, total issues, this week, this month |
| **Score trend** | Line chart | Score over all reviews |
| **7-day trend sparkline** | Inline SVG | Rolling review-score points with no additional dependency |
| **Severity distribution** | Doughnut chart | Critical / High / Medium / Low / Info breakdown |
| **Category distribution** | Horizontal bar | Issues grouped by category (security, performance, bugs, style, maintainability, accessibility, documentation) |
| **Review types** | Doughnut chart | Breakdown by review type (staged, commit, PR, file, folder, selection, agent) |
| **Model usage** | Horizontal bar | Reviews per AI model |
| **Most reviewed files** | Table | Top 15 most-reviewed files |
| **Profile usage** | Table | Review count and percentage per profile |
| **Weekly activity** | Table | Reviews and avg score per week (last 12 weeks) |

**Data export**: Export all review data as **CSV** or **JSON** for external analysis.

**Enhanced tracking** — every review now automatically records:
- **Duration**: Wall-clock time for each review
- **Review type**: Which command was used (staged changes, commit, PR, file review, agent, etc.)
- **Files reviewed**: Which files were in the diff
- **Issue categories**: Security, performance, bugs, style, maintainability, accessibility, and documentation findings detected via keyword analysis

> All analytics data is stored locally alongside review scores — no new dependencies or external services required.

### 37. Team Knowledge Base

Encode your team's architecture decisions, coding patterns, and review rules in a `.ollama-review-knowledge.yaml` file checked into your repository. The AI references these entries during every review, ensuring consistent enforcement of team conventions.

- **Command**: `Ollama Code Review: Reload Team Knowledge Base (.ollama-review-knowledge.yaml)` — manually refresh the cached knowledge (usually not needed, as the extension auto-detects changes).

**Example `.ollama-review-knowledge.yaml`:**

```yaml
# Architecture decisions
decisions:
  - id: ADR-001
    title: Use Redux for state management
    context: Need consistent state across the app
    decision: All global state must be managed through Redux; no local component state for shared data.
    date: "2024-01-15"
    tags: [state, redux, react]

  - id: ADR-002
    title: REST over GraphQL
    context: Team familiarity and simpler caching
    decision: All new API endpoints must be RESTful. GraphQL is not permitted without ADR approval.
    tags: [api, rest]

# Reusable code patterns
patterns:
  - id: PAT-001
    name: API error handling
    description: Standard try/catch with toast notification for all API calls
    tags: [error-handling, api]
    example: |
      try {
        const data = await api.fetch('/endpoint');
        return data;
      } catch (error) {
        toast.error(error.message);
        logger.error('API call failed', { error });
        throw error;
      }

  - id: PAT-002
    name: React component file structure
    description: Each component folder contains index.ts, Component.tsx, Component.test.tsx, and Component.module.css
    tags: [react, structure]

# Team rules (always applied)
rules:
  - Always use TypeScript strict mode
  - Prefer named exports over default exports
  - Tests are required for all business logic functions
  - Use Conventional Commits format for all commit messages
  - No console.log in production code — use the logger utility
```

**How it works:**
1. The extension loads the YAML file on startup and watches for changes
2. Knowledge entries are matched against the current diff using keyword relevance
3. Relevant decisions, patterns, and rules are injected into the review prompt
4. The AI cites specific entry IDs (e.g., `ADR-001`, `PAT-001`) when flagging violations
5. Rules are always included since they represent universal team conventions

**Knowledge entry types:**

| Type | Required Fields | Purpose |
|------|----------------|---------|
| **Decisions** | `id`, `title`, `decision` | Architecture Decision Records — the AI checks code against these |
| **Patterns** | `id`, `name`, `description` | Reusable code patterns with optional examples — the AI verifies adherence |
| **Rules** | (plain string) | Universal team conventions — always injected into reviews |

**Configuration** (under `ollama-code-review.knowledgeBase`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `true` | Load and inject knowledge base entries into reviews |
| `maxEntries` | `10` | Maximum number of knowledge entries per review |

> The knowledge base file is Git-friendly (YAML format) — all decisions are versioned with the repository. The extension auto-reloads on file changes.

### 38. RAG-Enhanced Reviews (Retrieval-Augmented Generation)

Boost review quality by automatically retrieving the most semantically similar code from your indexed codebase and injecting it as additional context. The AI gains a broader picture of how changed code relates to the rest of the project — enabling deeper, more accurate findings.

- **Command**: `Ollama Code Review: Index Codebase for RAG-Enhanced Reviews` — build or rebuild the codebase index (run this once, or after major refactors).
- **Command**: `Ollama Code Review: Clear RAG Codebase Index` — delete the local index to free space.

**How it works:**
1. Run **Index Codebase for RAG-Enhanced Reviews** to chunk and embed your workspace files (uses Ollama's `nomic-embed-text` model by default, with a TF-IDF fallback if the model isn't available)
2. Enable RAG in settings: `ollama-code-review.rag.enabled = true`
3. Every subsequent review automatically retrieves the top-N most similar snippets and appends them to the prompt
4. The AI cites these snippets when it finds related patterns, inconsistencies, or conventions

**Configuration** (under `ollama-code-review.rag`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `false` | Enable RAG-enhanced reviews |
| `indexOnStartup` | `false` | Re-index workspace on extension startup |
| `embeddingModel` | `nomic-embed-text` | Ollama embedding model (TF-IDF fallback if unavailable) |
| `maxResults` | `5` | Max similar snippets to inject per review |
| `similarityThreshold` | `0.65` | Minimum cosine similarity score (0–1) for inclusion |
| `includeGlob` | `**/*.{ts,js,tsx,...}` | File types to index |
| `excludeGlob` | `**/node_modules/**,...` | Paths to exclude from indexing |
| `chunkSize` | `1500` | Max characters per code chunk |
| `chunkOverlap` | `150` | Character overlap between chunks |

**Index storage:** The codebase index is persisted in VS Code's global storage as a JSON file — no external database required. The index survives restarts and only needs to be rebuilt when your codebase changes significantly.

> RAG retrieval is non-fatal — if the index is empty or retrieval fails, the review proceeds normally.

---

### 39. CI/CD Integration

Run AI-powered code reviews headlessly in your CI/CD pipelines using the standalone `@ollama-code-review/cli` package. Post review results to GitHub PRs automatically, fail pipelines based on severity thresholds, and integrate with any AI provider.

See the [CI/CD integration guide](https://ollama-code-review.netlify.app/docs/features/ci-cd) for an animated view of the agentic review flow and more pipeline examples.

**Install the CLI:**
```bash
npm install -g @ollama-code-review/cli
```

**Basic usage:**
```bash
# Review staged changes (local Ollama)
ollama-review --provider ollama --model qwen2.5-coder:14b-instruct-q4_0

# Review a PR diff with Claude, fail on high+ findings
ANTHROPIC_API_KEY=sk-... ollama-review \
  --provider claude \
  --model claude-sonnet-4-20250514 \
  --profile security \
  --fail-on-severity high \
  --output-format markdown

# Pipe from git diff
git diff origin/main...HEAD | ollama-review --provider gemini

# Post to GitHub PR automatically
ollama-review --provider claude --post-to-github --diff-base origin/main
```

**Supported providers in CI:** `ollama`, `claude`, `gemini`, `mistral`, `glm`, `minimax`, `openai-compatible`

**Output formats:** `text` (default), `markdown`, `json`, `sarif`, `github`, `gitlab`, `handoff`

```bash
# Structured handoff for a coding agent
ollama-review --output-format handoff --output-file handoff.json
```

**GitHub Actions — quick setup:**

```yaml
# .github/workflows/code-review.yml
name: AI Code Review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: '20' }
      - run: npm install -g @ollama-code-review/cli
      - name: AI Code Review
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          git diff origin/${{ github.base_ref }}...HEAD > /tmp/pr.diff
          ollama-review \
            --provider claude \
            --profile security \
            --fail-on-severity high \
            --post-to-github \
            --diff-file /tmp/pr.diff
```

**GitLab CI — quick setup:**

```yaml
ai-code-review:
  stage: review
  image: node:20-alpine
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
  before_script:
    - npm install -g @ollama-code-review/cli
  script:
    - git diff origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME...HEAD > /tmp/mr.diff
    - ollama-review --provider claude --profile general --diff-file /tmp/mr.diff
```

See `ci-templates/` for complete, production-ready workflow files with advanced configuration examples.

**Environment variables** (alternative to CLI flags):

| Variable | Description |
|----------|-------------|
| `OCR_PROVIDER` | AI provider |
| `OCR_MODEL` | Model name |
| `OCR_PROFILE` | Review profile |
| `OCR_FAIL_ON_SEVERITY` | Failure threshold |
| `OCR_OUTPUT_FORMAT` | Output format (`text`/`json`/`markdown`) |
| `OCR_OLLAMA_ENDPOINT` | Ollama API URL |
| `ANTHROPIC_API_KEY` | Claude API key |
| `GEMINI_API_KEY` | Gemini API key |
| `MISTRAL_API_KEY` | Mistral API key |
| `GLM_API_KEY` | GLM API key |
| `MINIMAX_API_KEY` | MiniMax API key |
| `OCR_OPENAI_COMPATIBLE_ENDPOINT` | OpenAI-compatible API base URL |
| `OCR_OPENAI_COMPATIBLE_API_KEY` | OpenAI-compatible API key |
| `OCR_OPENAI_COMPATIBLE_MODEL` | OpenAI-compatible model name |
| `GITHUB_TOKEN` | GitHub token for PR comments |

### 40. Streaming Responses

Get real-time, token-by-token output as the AI generates your review — no more waiting for the full response before seeing any feedback.

- **Supported providers**: Ollama, Claude (Anthropic), and any OpenAI-compatible server (LM Studio, vLLM, LocalAI, Groq, OpenRouter, etc.)
- **How it works**: The review panel opens immediately and text appears incrementally as tokens arrive, exactly like a chat interface.
- **Fallback**: Providers that don't support streaming (GLM, Hugging Face, Gemini, Mistral, MiniMax) continue to use the standard non-streaming path automatically.

**Configuration:**

```json
"ollama-code-review.streaming.enabled": true
```

Set to `false` to disable streaming and revert to the classic "wait for full response" behavior for all providers.

### 41. Rules Directory (.ollama-review/rules/)

Define plain-text review rules using Markdown files in a `.ollama-review/rules/` directory at your workspace root. No schema required — just write your rules and they are injected into every review.

This is a lightweight companion to the [Team Knowledge Base](#38-team-knowledge-base) — use rules for universal team conventions, and the knowledge base for structured Architecture Decision Records and patterns.

**Example structure:**

```
.ollama-review/
└── rules/
    ├── 01-typescript.md
    ├── 02-react.md
    └── 03-security.md
```

**Example `.ollama-review/rules/01-typescript.md`:**

```markdown
## TypeScript Rules

- Always use TypeScript strict mode (`"strict": true` in tsconfig.json)
- Never use the `any` type — use `unknown` and narrow with type guards
- Prefer named exports over default exports
- Use `const` assertions for literal types where possible
- All public API functions must have explicit return type annotations
```

**How it works:**
1. On extension activation, all `.md` files in `.ollama-review/rules/` are discovered and sorted by filename
2. Their contents are concatenated into a **Team Rules** section injected into every review prompt
3. A file watcher auto-reloads on any create, change, or delete event — no restart needed
4. Use the **"Reload Rules Directory"** command to manually flush the cache
5. Coexists with the Team Knowledge Base — both are injected if both are configured

**Settings:**

- **Command**: `Ollama Code Review: Reload Rules Directory (.ollama-review/rules/)` — manually flush the rules cache

> Rules are plain Markdown, so they're easy to write, review, and version-control alongside your code. Use numbered filenames (e.g., `01-typescript.md`, `02-react.md`) to control injection order.

### 42. Persistent AI Review Chat Sidebar

A dedicated AI chat panel pinned to the VS Code Activity Bar — always accessible, with full conversation history that persists across sessions. Use it for free-form AI assistance, to discuss a code review, or to ask questions about your staged changes.

- **Activity Bar icon**: Click the **AI Review** icon (`$(comment-discussion)`) in the Activity Bar to open the chat sidebar.
- **Command**: `AI Review: Focus AI Review Chat` — focus the chat sidebar from the Command Palette or keyboard shortcut.
- **💬 Discuss button**: After any code review, click the **💬 Discuss** button in the review panel toolbar to send the full review into the sidebar and start a discussion with the AI.

**Chat commands:**

| Command | Description |
|---------|-------------|
| `/staged` | Load the currently staged git diff into the conversation as context |
| `/help` | Show all available chat commands |

**Features:**
- **Persistent history**: Conversations are saved in VS Code's global state and survive restarts. Each conversation is auto-titled based on your first message.
- **Multi-conversation management**: Start new conversations, switch between them, or clear history — all within the sidebar.
- **Streaming responses**: Tokens stream in real-time for supported providers (Ollama, Claude, OpenAI-compatible).
- **All providers supported**: Works with Ollama, Claude, Gemini, Mistral, MiniMax, GLM, Hugging Face, and OpenAI-compatible endpoints.
- **Review integration**: When you click **💬 Discuss** in the review panel, the full review context is injected as a system message so the AI can answer follow-up questions about specific findings.
- **✨ Agentic Workspace Editing**: When using agentic models (like `v0` or `claude`), the AI can now autonomously **create, update, or delete files** in your workspace. 
  - **Human-in-the-Loop**: For security, a modal confirmation dialog appears in VS Code before any file modification is executed. You can review the target path and action before approving.
- **📁 Manual File Creation**: Every code block in the chat history now features a **Create** button. Click it to manually save the code snippet to a new file; the extension will prompt you for the desired file path.

**Getting started:**
1. Click the **AI Review** icon in the Activity Bar (or use the Command Palette: `AI Review: Focus AI Review Chat`)
2. Type a question or use `/staged` to load your staged changes
3. After completing a code review, click **💬 Discuss** to continue the conversation in the sidebar

### 43. @-Context Mentions in Chat

Type `@` in the chat input to instantly inject rich context into your AI conversation — no copy-pasting required. The extension shows an autocomplete dropdown as you type, and resolves the referenced content before sending it to the AI.

**Available @-mentions:**

| Mention | Description |
|---------|-------------|
| `@file <path>` | Include a workspace file — opens a VS Code file picker to select the file |
| `@diff` | Include the current staged git changes |
| `@selection` | Include the text currently selected in the active editor |
| `@review` | Include the most recent AI code review |
| `@knowledge` | Include relevant entries from the Team Knowledge Base (`.ollama-review-knowledge.yaml`) |

**Usage:**
1. Start typing `@` in the chat input — the autocomplete dropdown appears immediately
2. Continue typing to filter (e.g., `@fi` shows `@file`, `@sel` shows `@selection`)
3. Use **↑ / ↓** to navigate, **Tab** or **Enter** to select, **Esc** to dismiss
4. For `@file`: a VS Code file picker opens; the selected path is inserted automatically
5. Combine with your question: `@file src/auth.ts what does the token validation do?`
6. Send — the extension resolves all @-mentions and injects their content into the AI prompt

**How it works:**
- @-mention tokens are resolved in the extension host (not the webview) for full workspace access
- Resolved contexts appear as a "Context References" section in the AI prompt
- Each context is capped at 8,000 characters to stay within model token budgets
- Unresolved mentions (e.g., `@review` with no prior review) show a status warning and are skipped
- Multiple @-mentions can be combined in a single message

### 44. Inline Edit Mode (AI)

Highlight any code in your editor, press `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac), describe the change you want in plain English, and the AI streams the replacement code side-by-side before you accept or reject.

**How to use:**
1. Select code in any editor (or place your cursor on a line for single-line edits)
2. Press `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac) — or right-click and choose **Ollama Code Review: Inline Edit (AI)**
3. Type a natural-language description of the desired change, e.g.:
   - `"Convert to async/await with try-catch"`
   - `"Rename the parameter to camelCase"`
   - `"Add null checks before accessing properties"`
4. The AI streams its response into a side-by-side diff panel — original on the left, generated on the right
5. Click **Accept** to apply the change or **Reject** to discard it

**Key behaviours:**
- Streaming responses: tokens appear in real-time for providers that support streaming (Ollama, Claude, OpenAI-compatible)
- Non-streaming providers generate the full replacement and display it when complete
- Markdown fences are automatically stripped if the model accidentally wraps the output
- Accept uses VS Code's native `TextEditor.edit()` so the change is fully integrated into the undo/redo stack
- Works with all 8 supported AI providers

### 45. Semantic Version Bump Advisor (F-028)

Instantly determine the right semantic version bump for your next release. The AI analyzes your staged changes (or uncommitted diff) and recommends a **MAJOR**, **MINOR**, or **PATCH** bump based on the Semantic Versioning specification — with detailed reasoning and a ready-to-apply version string.

- **Command**: `Ollama Code Review: Suggest Version Bump (Semantic Versioning)` — available from the Command Palette and the Source Control panel title bar (`$(tag)` icon).

**What the AI analyzes:**

| Bump | When applied |
|------|-------------|
| **🔴 MAJOR** | Breaking changes: removed/renamed APIs, changed function signatures, behavior changes that break existing usage |
| **🟡 MINOR** | New features added in a backwards-compatible way: new functions, new optional parameters, new exports |
| **🟢 PATCH** | Bug fixes, performance improvements, refactoring, docs — no API changes |

**Workflow:**
1. Stage your changes (or leave them uncommitted)
2. Run `Ollama Code Review: Suggest Version Bump (Semantic Versioning)` from the Command Palette or SCM panel
3. The AI reviews the diff and responds with:
   - The recommended bump type (MAJOR / MINOR / PATCH)
   - The suggested new version string (e.g., `1.4.0 → 1.5.0`)
   - Confidence level (High / Medium / Low)
   - Lists of breaking changes, new features, and bug fixes found
4. Choose to:
   - **Apply version** — automatically updates `package.json` with the new version
   - **Copy version** — copies the suggested version to your clipboard
   - **View Details** — opens the Output Channel with the full analysis

**Output example:**
```
🟡 MINOR bump recommended
📦 1.4.0 → 1.5.0  (High confidence)

New Features:
• Added suggestVersionBump command with package.json auto-update

Bug Fixes:
• (none)

Reasons:
• New backwards-compatible command added to extension API
```

> Works with all supported AI providers. The diff is capped at 12,000 characters for token budget management. If no `package.json` is found in the workspace root, the "Apply version" option is hidden but the recommendation and copy actions are still available.

---

### 46. Review Annotations — Inline Editor Decorations (F-029)

See review findings **directly in your source code** without switching to the review panel. After every review, findings are displayed as inline editor decorations with severity-based gutter icons, line highlights, and rich hover tooltips.

- **Commands**:
  - `Ollama Code Review: Toggle Review Annotations in Editor` — show/hide annotations
  - `Ollama Code Review: Clear Review Annotations` — remove all annotations

**How it works:**

1. Run any code review (staged changes, commit, PR, file, or agent review)
2. Findings with file and line references are automatically mapped to your open editors
3. Each finding appears as:
   - A **gutter icon** indicating severity (error, warning, info, lightbulb, comment)
   - A **line highlight** with a subtle severity-based background color
   - An **inline summary** after the line showing the finding message
   - A **hover tooltip** with full finding details and code suggestions

**Severity styling:**

| Severity | Gutter Icon | Highlight Color | Overview Ruler |
|----------|-------------|-----------------|----------------|
| Critical | `$(error)` | Red tint | Red |
| High | `$(warning)` | Orange tint | Orange |
| Medium | `$(info)` | Blue tint | Blue |
| Low | `$(lightbulb)` | Green tint | Green |
| Info | `$(comment)` | Gray tint | Gray |

**Configuration** (`ollama-code-review.annotations`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `true` | Enable inline annotations after each review |
| `showGutter` | `true` | Show severity icons in the editor gutter |
| `showLineHighlight` | `true` | Highlight finding lines with severity colors |
| `showHover` | `true` | Show detailed finding information on hover |

> Annotations persist until the next review or until cleared manually. Toggle visibility on/off without losing the data using the toggle command. Works with all review types: staged, commit, PR, file, folder, selection, and agent reviews.

---

### 47. Multi-Model Review Comparison (F-030)

Run the **same code review across multiple AI models in parallel** and compare results side-by-side. Ideal for evaluating which model works best for your codebase, cross-referencing findings, or comparing cost/speed/quality tradeoffs.

- **Command**: `Ollama Code Review: Compare Models Review`

**How it works:**

1. Stage your changes in Git
2. Run the "Compare Models Review" command from the command palette or the SCM title bar
3. Select **2-4 models** from the multi-select picker (cloud + local Ollama models)
4. All selected models review the same diff **in parallel**
5. Results appear in a **side-by-side comparison panel** with:
   - A **summary table** showing score, duration, and finding counts per model
   - **Best score** and **Fastest** badges for quick identification
   - Full review text for each model with syntax-highlighted Markdown
   - One-click **Copy** button per review

**Summary table columns:**

| Column | Description |
|--------|-------------|
| Model | Model name |
| Score | Quality score (0-100) with "Best" badge |
| Duration | Wall-clock time with "Fastest" badge |
| Findings | Critical / High / Medium / Low counts |

> All configured providers (Ollama, Claude, Gemini, Mistral, GLM, MiniMax, OpenAI-compatible) are available in the model picker. Local Ollama models are auto-discovered. Reviews use the same prompt template, profile, skills, and settings as regular reviews.

---

### 48. Review Findings Explorer (F-031)

A dedicated **tree view** in the VS Code sidebar that displays all findings from the most recent code review, organized by file and severity. Works like a "Problems Panel" specifically for AI review findings.

- **Location**: Appears in the **AI Review** sidebar (same activity bar as the Chat panel)
- **Commands**: `Ollama Code Review: Clear Findings Explorer`

**How it works:**

1. Run any code review (staged changes, commit, PR, file, folder, agent, or multi-model comparison)
2. The **Findings** tree view automatically populates in the sidebar
3. Findings are grouped by **file**, sorted by severity (critical first)
4. Each finding shows its **severity icon**, **line number**, and a **message preview**
5. **Click any finding** to navigate directly to the file and line in the editor
6. Hover over a finding for the **full message and suggestion** in a tooltip

**Tree structure:**

| Level | Content | Icon |
|-------|---------|------|
| File node | File path with severity summary | Highest severity icon |
| Finding node | `L42: message preview...` | Severity-specific icon |

**Severity icons:**

| Severity | Icon |
|----------|------|
| Critical | Error (red) |
| High | Warning (orange) |
| Medium | Info (blue) |
| Low | Lightbulb (green) |
| Info | Comment (gray) |

> The Findings Explorer appears automatically when findings are available and can be cleared with the toolbar button or the "Clear Findings Explorer" command.

---

### 49. Contentstack Schema Validation (F-032)

Validate Contentstack CMS field names used in your source code against actual Content Type schemas. When enabled, the extension fetches schemas from the Contentstack Management API or a local JSON export, detects field accesses in code (dot access, bracket notation, destructuring, optional chaining), and flags mismatched field names — with Levenshtein-distance-based spelling suggestions — directly in the AI review.

- **Command**: `Ollama Code Review: Reload Contentstack Schema Cache` — manually clear the cached schemas to force re-fetching on the next review.

**How it works:**

1. Configure your schema source (`api` or `local`) in settings
2. Enable the feature: `ollama-code-review.contentstack.enabled = true`
3. Every review automatically:
   - Loads Content Type schemas from the configured source
   - Parses source code for Contentstack field access patterns (dot, bracket, destructuring, optional chaining)
   - Validates detected field names against the schema using Levenshtein-distance matching
   - Injects a validation context section into the AI review prompt so findings include specific field-name mismatches with correction suggestions

**Schema sources:**

| Source | Description |
|--------|-------------|
| `local` | Read schemas from a local JSON export file (default: `.contentstack/schema.json`) |
| `api` | Fetch schemas directly from the Contentstack Management API (requires API key and Management Token) |

**Field access patterns detected:**

- Dot notation: `entry.hero_title`
- Bracket notation: `entry['hero_title']`
- Destructuring: `const { hero_title } = entry`
- Optional chaining: `entry?.hero_title`

**Configuration** (under `ollama-code-review.contentstack`):

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `false` | Enable Contentstack schema validation during reviews |
| `schemaSource` | `local` | Schema source: `api` or `local` |
| `apiKey` | `""` | Contentstack Stack API key (required for `api` source) |
| `managementToken` | `""` | Contentstack Management Token (required for `api` source) |
| `apiHost` | `https://api.contentstack.io` | API host URL (use region-specific URLs for EU/Azure stacks) |
| `localSchemaPath` | `.contentstack/schema.json` | Path to local JSON schema export file, relative to workspace root |
| `maxContentTypes` | `5` | Maximum number of content type schemas to inject per review prompt (1–20) |

**Getting started with a local schema:**

1. Export your Content Type schemas from Contentstack (**Stack → Developer Hub → Export**)
2. Save the export as `.contentstack/schema.json` in your workspace root
3. Enable validation in settings: `ollama-code-review.contentstack.enabled = true`
4. Run any review — the AI will now flag field name mismatches and include spelling suggestions

**Getting started with the API:**

1. Get your Stack API Key and Management Token from the Contentstack Dashboard → **Settings → Stack**
2. Set `ollama-code-review.contentstack.apiKey` and `ollama-code-review.contentstack.managementToken`
3. Set `ollama-code-review.contentstack.schemaSource` to `api`
4. Enable validation: `ollama-code-review.contentstack.enabled = true`

> Schema data is cached for the lifetime of the workspace session. Use the **Reload Contentstack Schema Cache** command or edit `.contentstack/schema.json` (auto-detected by file watcher) to invalidate the cache. Validation failures are non-fatal — if the schema can't be loaded, the review proceeds normally.

### 50. Auto-Review on Save — Background Code Quality Monitor (F-043)

Passive, always-on code quality feedback without interrupting your workflow. When enabled, every file save triggers a silent AI review in the background. Findings appear as inline annotations and an optional notification — no need to manually invoke a review command.

> **Disabled by default** to avoid unexpected API calls. Enable it in settings or via the command palette when you want continuous feedback.

**How it works:**

1. Enable via **Command Palette** → `Ollama Code Review: Toggle Auto-Review on Save`, or set `ollama-code-review.autoReview.enabled: true` in your settings.
2. The status bar shows an `$(eye) Auto` badge when active, `$(eye-closed) Auto` when off, and `$(sync~spin) Auto (N)` while reviewing.
3. Each time you save a supported file (TypeScript, JavaScript, Python, Rust, Go, Java, PHP, and more), a debounced review starts in the background.
4. When findings above your configured **minSeverity** threshold are detected, a non-blocking notification appears: click **"View Review"** to open the full review panel, or **"Dismiss"** to ignore.
5. Inline annotations (gutter icons, line highlights, hover tooltips) are applied to the saved file so you can see issues without leaving the editor.

**Features:**

- **Debounced saves** — configurable delay (default 3 s) prevents excessive API calls when saving rapidly.
- **Smart exclusions** — `node_modules`, test files, `dist/`, and other noisy paths are skipped by default; fully configurable.
- **Severity filter** — only notify for `critical` / `high` / `medium` / `low` findings; defaults to `high`.
- **Annotation integration** — reuses the F-029 inline decoration system; respects your `annotations.enabled` setting.
- **Non-blocking** — runs in a background promise; never blocks typing or saving.
- **Status bar indicator** — always visible, click to toggle on/off.

**Commands:**

| Command | Description |
|---------|-------------|
| `ollama-code-review.toggleAutoReview` | Toggle Auto-Review on Save on or off |

**Settings (`ollama-code-review.autoReview`):**

| Property | Default | Description |
|----------|---------|-------------|
| `enabled` | `false` | Enable background AI review on every file save |
| `debounceMs` | `3000` | Milliseconds to wait after the last save before triggering a review (min 500) |
| `minSeverity` | `"high"` | Only notify when findings at or above this level are found (`critical` / `high` / `medium` / `low`) |
| `excludePatterns` | `["**/node_modules/**", "**/*.test.*", …]` | Glob patterns for files to skip |
| `showAnnotations` | `true` | Apply inline editor annotations after each auto-review |
| `notifyOnFindings` | `true` | Show a pop-up notification when relevant findings are found |

**Example settings.json configuration:**

```json
"ollama-code-review.autoReview": {
  "enabled": true,
  "debounceMs": 2000,
  "minSeverity": "high",
  "excludePatterns": [
    "**/node_modules/**",
    "**/*.test.*",
    "**/*.spec.*",
    "**/dist/**"
  ],
  "showAnnotations": true,
  "notifyOnFindings": true
}
```

> **Tip:** Pair Auto-Review with a fast model (e.g., `gemini-2.5-flash` or a local Ollama `qwen2.5-coder:7b`) and set `minSeverity` to `critical` for near-zero noise during development.

---

### 51. Quick Fix from Review Findings (F-033)

One-click AI-powered fixes for issues found during code reviews. After any review completes, findings that reference a specific file and line can be fixed directly from the **Findings Explorer** sidebar or from **inline annotation hover tooltips** — no need to manually copy issues and navigate to the Fix command.

- **Findings Explorer**: Each finding with a file reference shows a wrench icon (`$(wrench)`) inline button. Click it to send the surrounding code and the finding description to the AI, which generates a fix shown in the Fix Preview panel.
- **Annotation Hovers**: When hovering over an annotated line in the editor (F-029), a **Quick Fix** link appears at the bottom of the tooltip. Clicking it triggers the same AI-powered fix workflow.
- **Fix Preview**: The generated fix is displayed in the existing side-by-side Fix Preview panel (from F-005) with "Apply Fix" and "Dismiss" buttons.

**How it works:**

1. Run any review (staged changes, commit, PR, file, agent, etc.)
2. Findings appear in the Findings Explorer sidebar and as inline annotations
3. Click the wrench icon on a finding in the explorer, or click "Quick Fix" in the annotation hover
4. The AI reads ~30 lines of surrounding code and the finding details
5. A fix is generated and shown in the Fix Preview panel
6. Click "Apply Fix" to apply the change, or "Dismiss" to cancel

**Command:**

| Command | Description |
|---------|-------------|
| `ollama-code-review.fixFinding` | Generate an AI fix for a specific review finding |

> Quick Fix requires the finding to have a file and line reference. Findings without file references (e.g., general observations) show a non-actionable context in the tree view. The fix uses the same AI provider and model as your regular reviews.

---

### 52. Scan for Secrets

Detect accidentally committed secrets (API keys, tokens, passwords, private keys) in your staged changes or files before they reach your repository.

- **Command**: `Ollama Code Review: Scan for Secrets`

The scanner uses **regex pattern detection** for common secret patterns (API keys, JWT tokens, connection strings, private keys, and other sensitive data) combined with **Shannon entropy filtering** to suppress false positives — identifiers, CSS class names, and other low-entropy strings are automatically excluded, so you only see findings with genuine random/secret-looking values.

---

### 53. Impact Analysis & API Guard (F-041)
Analyze the downstream impact of your changes before you commit. The extension identifies modified public APIs, exported functions, and data structures, and warns you about potential breaking changes in other parts of the workspace.
- **API Change Detection**: Automatically detects changes to function signatures, exported constants, and interface definitions.
- **Downstream Impact Graph**: Visualizes which files and modules depend on the modified code, helping you identify areas that might need corresponding updates.
- **API Guard**: A status bar alert and notification trigger when high-impact API changes are detected, serving as a "second pair of eyes" for architectural integrity.
- **Status bar action**: `ollama-code-review.showImpactedFiles` — view a detailed list of workspace files affected by your current changes when a signature change is detected.

---

### 54. Copy / Explain File with Imports (for LLM)

Quickly prepare code context for pasting into external LLMs (ChatGPT, Claude, etc.) or for understanding complex files with their dependency tree.

- **Command**: `Ollama Code Review: Explain File with Imports` — get an AI explanation of the current file along with its resolved imports, so you understand how it fits into the codebase.
- **Command**: `Ollama Code Review: Copy File with Imports (for LLM)` — copy the current file's source code together with the contents of its imported modules to your clipboard. Perfect for pasting into external AI chat tools with full context.
- **Command**: `Ollama Code Review: Copy Function with Imports (for LLM)` — select a function, and copy it along with only the imports it uses. Produces a minimal, self-contained snippet ideal for LLM prompts.

All three commands are available from the **editor context menu** (right-click) and the **Explorer context menu**.

> These commands resolve ES6/CommonJS imports, read the referenced files, and bundle everything together — so the AI (or you) gets the full picture without manually chasing imports.

---

### 55. Ask AI About Finding

After a code review, ask the AI to explain a specific finding in more detail — directly from the **Findings Explorer** sidebar.

- **Command**: `Ollama Code Review: Ask AI About Finding`
- **Quick Access**: Click the chat icon (`$(comment-discussion)`) inline button on any finding in the Findings Explorer tree view.

The finding's message, severity, file context, and any suggestions are sent to the AI sidebar chat, where you can have a conversation about the issue, ask for alternative approaches, or request more context.

---

### 56. Findings Severity Filter & Export (F-034)

Filter the Findings Explorer by severity and export findings as a Markdown checklist — making it easy to focus on what matters most and share findings with your team.

**Filtering:**

- Click the **Filter** toolbar button (`$(filter)`) in the Findings Explorer to open a multi-select severity picker
- Check/uncheck severity levels (`critical`, `high`, `medium`, `low`, `info`) to show or hide findings instantly
- When a filter is active, the tree description shows **"Showing N of M"** and a **Clear Filter** (`$(clear-all)`) button appears in the toolbar
- The filter applies to both the tree view and the Markdown export

**Export:**

- Click the **Export** toolbar button (`$(markdown)`) to generate a Markdown checklist of all currently visible findings, grouped by file
- Choose to **copy to clipboard** or **save as a `.md` file**

**Export format:**

```markdown
# Review Findings

**12 findings:** 🔴 2 critical | 🟠 4 high | 🔵 3 medium | 🟢 3 low

## src/auth.ts

- [ ] 🔴 **critical** (L42): SQL injection via unsanitized user input
  - **Suggestion:** Use parameterized queries instead
- [ ] 🟠 **high** (L87): Missing error handling in async callback
```

**Commands:**

| Command | Description |
|---------|-------------|
| `ollama-code-review.filterFindings` | Open multi-select severity filter picker |
| `ollama-code-review.showAllFindings` | Clear filter and show all findings |
| `ollama-code-review.exportFindings` | Export findings as Markdown (clipboard or file) |

---

### 57. View Finding Diff (F-044)

Open a native VS Code **diff editor** for any finding in the Findings Explorer, showing the exact changes between the last Git commit (`HEAD`) and your current working file.

- Click the **diff icon** (`$(diff)`) on a finding node or file node in the Findings Explorer
- VS Code's built-in side-by-side diff editor opens with the title `<file> [SEVERITY] — Review Diff`
- The editor automatically **scrolls to the finding's line** so you can see the relevant change in context
- New/untracked files show all lines as additions (empty "before" side)

**Command:**

| Command | Description |
|---------|-------------|
| `ollama-code-review.viewFindingDiff` | Open the VS Code diff editor for a finding's file (HEAD vs working copy) |

> This complements **Quick Fix from Review Findings** (Section 50) — use View Diff to understand the change, then Quick Fix to resolve it.

### 58. Chrome Extension (Companion) - Local Browser Review (F-045)

The **OCR Browser Review** extension is a companion Chrome extension that allows you to review GitHub Pull Requests and GitLab Merge Requests directly in your browser using local context from your VS Code workspace.

**Key Features:**
- **Automatic Detection**: Automatically detects GitHub PR and GitLab MR pages.
- **Review with AI Button**: Adds a "Review with AI" button directly to the PR/MR interface.
- **Local Context**: Connects to the VS Code MCP server to fetch repository-specific context (diffs, files) without manual copy-pasting.
- **Browser-Side Inference**: Uses **WebLLM + WebGPU** to run AI models directly in your browser for maximum privacy and speed.

**Setup Instructions:**

1. **Build the Extension**:
   ```bash
   npm run build:chrome-extension
   ```
2. **Load in Chrome**:
   - Open `chrome://extensions` and enable **Developer mode**.
   - Click **Load unpacked** and select the `chrome-extension/` folder in this repository.
3. **Configure VS Code and Chrome**:
   - Enable `ollama-code-review.mcp.enabled` in VS Code settings.
   - Copy the Chrome extension ID from `chrome://extensions` and add `chrome-extension://<extension-id>` to `ollama-code-review.mcp.allowedOrigins`. Wildcards are not accepted.
   - Run **Ollama Code Review: Configure MCP Security (Auth Token)** and enter the same token in the browser overlay. The token is stored in VS Code SecretStorage and Chrome session storage.
4. **Use**:
   - Navigate to any GitHub PR or GitLab MR.
   - Click the **Review with AI** button that appears on the page.

> **Note**: The browser extension requires the corresponding repository to be open in VS Code to fetch the necessary context via the MCP server. MCP is read-only by default; write tools require explicit opt-in and authentication.

---

## Extension Settings

This extension contributes the following settings to your VS Code `settings.json`. API keys, tokens, app passwords, and webhook URLs are stored in VS Code SecretStorage when configured through the extension; legacy settings are only a migration fallback.

* `ollama-code-review.model`: Supports local Ollama models, cloud models (`gemma4:31b-cloud`, `qwen3-coder:480b-cloud`, `glm-4.7:cloud`), Claude models (`claude-sonnet-4-20250514`, `claude-opus-4-20250514`, `claude-3-7-sonnet-20250219`), Gemini models (`gemini-2.5-flash`, `gemini-2.5-pro`), Mistral models (`mistral-large-latest`, `mistral-small-latest`, `codestral-latest`), MiniMax models (`MiniMax-M2.5`), GLM models (`glm-4.7-flash`), Hugging Face (`huggingface`), any OpenAI-compatible server (`openai-compatible`), or `custom`.
* `ollama-code-review.customModel`: Specify your own model name if you select "custom" in the model setting.
* `ollama-code-review.autoSelectModel`: When `true`, the extension automatically switches to the best model before each review, based on task type, languages detected in the diff, and diff size. The recommendation engine scores all configured models and selects the highest scorer.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.claudeApiKey`: Your Anthropic API key for Claude models.
* `ollama-code-review.glmApiKey`: Your Z.AI (BigModel/Zhipu) API key for GLM models.
* `ollama-code-review.hfApiKey`: Your Hugging Face API token for using Hugging Face models.
* `ollama-code-review.hfModel`: The Hugging Face model to use (default: `Qwen/Qwen2.5-Coder-7B-Instruct`).
* `ollama-code-review.hfPopularModels`: Customize the list of popular Hugging Face models shown in the model picker submenu.
* `ollama-code-review.geminiApiKey`: Your Google AI Studio API key for Gemini models.
* `ollama-code-review.mistralApiKey`: Your Mistral AI API key for Mistral models.
* `ollama-code-review.minimaxApiKey`: Your MiniMax API key for MiniMax models.
* `ollama-code-review.v0ApiKey`: Your v0 API key for v0 models. Get one at [v0.dev/chat/settings/keys](https://v0.dev/chat/settings/keys).
* `ollama-code-review.openaiCompatible.endpoint`: Base URL for any OpenAI-compatible server.
    * **Default**: `"http://localhost:1234/v1"` (LM Studio default)
    * Examples: `http://localhost:8080/v1` (LocalAI), `https://api.groq.com/openai/v1` (Groq), `https://openrouter.ai/api/v1` (OpenRouter)
* `ollama-code-review.openaiCompatible.apiKey`: API key for the OpenAI-compatible endpoint. Leave empty for local servers that don't require authentication.
* `ollama-code-review.openaiCompatible.model`: The model name to request from the endpoint (e.g., `lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF`, `llama3`, `gpt-4o`).
* `ollama-code-review.endpoint`: The API endpoint for your local Ollama instance's generate API.
    * **Type**: `string`
    * **Default**: `"http://localhost:11434/api/generate"`
* `ollama-code-review.skills.defaultRepository`: The GitHub repository to fetch skills from.
    * **Default**: `"vercel-labs/agent-skills"`
* `ollama-code-review.skills.additionalRepositories`: Additional GitHub repositories to fetch skills from (combined with default).
    * **Type**: `array`
    * **Default**: `[]`
* `ollama-code-review.skills.autoApply`: If enabled, selected skills are automatically applied to all subsequent reviews.
    * **Default**: `true`
    * **Note**: Multiple skills can be selected and will be combined in reviews.
* `ollama-code-review.projectCode`: Specify your project or Jira ticket prefix (e.g., `PROJ`). If a ticket ID matching this prefix is found in the branch name, it is automatically injected into commit message prompts.
* `ollama-code-review.defaultBaseBranch`: The default base branch or git ref to compare against when using "Review Changes Between Two Branches" (default: `main`).
* `ollama-code-review.temperature`: The creativity of the AI's response (0.0 for deterministic, 1.0 for very creative).
    * **Type**: `number`
    * **Default**: `0`
* `ollama-code-review.frameworks`: Specify frameworks or libraries (e.g., `React`, `Node.js`) to receive more tailored code reviews aligned with their specific conventions and best practices.
    * **Type**: `array`
    * **Default**: `["React"]`
![Config Frameworks](images/setting-frameworks.png)
* `ollama-code-review.prompt.review`: Custom prompt template for code reviews. Use `${code}`, `${frameworks}`, `${skills}`, and `${profile}` as placeholders. Leave empty to use the built-in default. Can be overridden by `.ollama-review.yaml` at workspace root.
    * **Type**: `string` (multiline)
* `ollama-code-review.prompt.commitMessage`: Custom prompt template for commit message generation. Use `${diff}` and `${draftMessage}` as placeholders. Leave empty to use the built-in default. Can be overridden by `.ollama-review.yaml` at workspace root.
    * **Type**: `string` (multiline)
* `ollama-code-review.diffFilter`: Configure diff filtering to exclude noise from reviews. Can be partially overridden by `.ollama-review.yaml` at workspace root (YAML values merged on top of settings).
    * `ignorePaths`: Glob patterns for paths to ignore (default: `node_modules`, lock files, `dist`, `build`, `out`, `.next`, `coverage`)
    * `ignorePatterns`: File name patterns to ignore (default: `*.min.js`, `*.min.css`, `*.map`, `*.generated.*`, `*.g.ts`, `*.d.ts.map`)
    * `maxFileLines`: Warn when a file has more changed lines than this (default: `500`)
    * `ignoreFormattingOnly`: Skip files with only whitespace/formatting changes (default: `false`)
* `ollama-code-review.customProfiles`: Define custom review profiles as a JSON array. Each object supports `name`, `focusAreas` (array of strings), `severity` (`low` | `medium` | `high`), and an optional `description`.
* `ollama-code-review.github.token`: GitHub Personal Access Token with the **`repo`** scope, used for reviewing GitHub PRs and posting review comments. Get one at [github.com/settings/tokens](https://github.com/settings/tokens).
* `ollama-code-review.github.commentStyle`: Controls how AI reviews are posted to GitHub PRs.
    * `summary` _(default)_ — A single top-level PR comment with the full review.
    * `inline` — Comments placed on specific changed lines.
    * `both` — Summary comment plus inline comments.
* `ollama-code-review.github.gistToken`: GitHub Personal Access Token with the `gist` scope, used to create private Gists from review results. Get one at [github.com/settings/tokens](https://github.com/settings/tokens).
* `ollama-code-review.preCommitGuard.severityThreshold`: Block commits when AI findings reach or exceed this severity level.
    * **Options**: `critical`, `high` _(default)_, `medium`, `low`
* `ollama-code-review.preCommitGuard.timeout`: Timeout in seconds for the AI review during Review & Commit (range: 10–300).
    * **Default**: `60`
* `ollama-code-review.contextGathering`: Configure multi-file contextual analysis. Related files are automatically resolved and included in review prompts.
    * `enabled`: Include related files as context (default: `true`)
    * `maxFiles`: Maximum number of context files to include (default: `10`)
    * `includeTests`: Discover and include related test/spec files (default: `true`)
    * `includeTypeDefinitions`: Include `.d.ts` type definitions for changed TypeScript modules (default: `true`)
* `ollama-code-review.notifications.slack.webhookUrl`: Slack incoming webhook URL. When set, a review summary is posted to your Slack channel after each review.
    * **Default**: `""`
* `ollama-code-review.notifications.teams.webhookUrl`: Microsoft Teams incoming webhook URL. When set, a review summary card is posted to your Teams channel after each review.
    * **Default**: `""`
* `ollama-code-review.notifications.discord.webhookUrl`: Discord webhook URL. When set, a review embed is posted to your Discord channel after each review.
    * **Default**: `""`
* `ollama-code-review.notifications.triggerOn`: Only send notifications when the review contains findings at or above these severity levels. An empty array always sends notifications.
    * **Type**: `array`
    * **Default**: `["critical", "high"]`
    * **Options**: `critical`, `high`, `medium`, `low`
* `ollama-code-review.batch.maxFileSizeKb`: Maximum file size (in KB) for batch file reviews. Files larger than this limit are truncated before being sent to the AI.
    * **Type**: `number`
    * **Default**: `100`
* `ollama-code-review.batch.includeGlob`: Glob pattern for file types to include in folder reviews (e.g., `reviewFolder` command).
    * **Default**: `**/*.{ts,js,tsx,jsx,py,java,cs,go,rb,php,rs,swift,kt,vue,svelte,html,css,scss,json,yaml,yml,md}`
* `ollama-code-review.batch.excludeGlob`: Comma-separated glob patterns for paths to exclude from folder reviews.
    * **Default**: `**/node_modules/**,**/dist/**,**/build/**,**/out/**,**/.next/**,**/coverage/**`
* `ollama-code-review.knowledgeBase`: Configure the Team Knowledge Base for encoding team decisions, patterns, and rules.
    * `enabled`: Load and inject knowledge base entries into review prompts (default: `true`)
    * `maxEntries`: Maximum number of knowledge entries to inject per review (default: `10`, range: 1–50)
* `ollama-code-review.gitlab.token`: GitLab Personal Access Token with the `api` scope for reviewing MRs and posting comments.
    * **Default**: `""`
* `ollama-code-review.gitlab.baseUrl`: Base URL of your GitLab instance for self-hosted installations.
    * **Default**: `"https://gitlab.com"`
* `ollama-code-review.bitbucket.username`: Your Bitbucket username for API authentication.
    * **Default**: `""`
* `ollama-code-review.bitbucket.appPassword`: Bitbucket App Password with `Pullrequests: Read` and `Pullrequests: Write` scopes.
    * **Default**: `""`
* `ollama-code-review.rag`: Configure RAG-Enhanced Reviews (F-009). Index your codebase for semantic code retrieval during reviews.
    * `enabled`: Enable RAG context injection during reviews (default: `false`)
    * `indexOnStartup`: Re-index workspace on startup (default: `false`)
    * `embeddingModel`: Ollama embedding model for indexing (default: `"nomic-embed-text"`)
    * `maxResults`: Max similar code snippets to inject per review (default: `5`, range: 1–20)
    * `similarityThreshold`: Minimum cosine similarity score for inclusion (default: `0.65`, range: 0–1)
    * `includeGlob`: Glob pattern for files to index (default: common source file types)
    * `excludeGlob`: Comma-separated patterns to exclude from indexing (default: `node_modules`, `dist`, etc.)
    * `chunkSize`: Max characters per code chunk (default: `1500`)
    * `chunkOverlap`: Character overlap between chunks (default: `150`)
* `ollama-code-review.streaming.enabled`: Enable streaming responses for supported providers (Ollama, Claude, OpenAI-compatible). Review text appears token-by-token in the review panel as it is generated. Providers that don't support streaming automatically fall back to non-streaming mode.
    * **Type**: `boolean`
    * **Default**: `true`
* `ollama-code-review.mcp.enabled`: Enable the built-in MCP server so local MCP clients can connect to the extension.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.mcp.port`: Port used by the built-in MCP server.
    * **Type**: `number`
    * **Default**: `19840`
* `ollama-code-review.mcp.autoKillPortConflicts`: When enabled, the extension tries to terminate the existing local process using the configured MCP port before starting its own MCP server.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.mcp.allowedOrigins`: Exact browser origins allowed for the built-in MCP server; wildcards are rejected.
    * **Type**: `array`
    * **Default**: `[]`
* `ollama-code-review.mcp.authToken`: Legacy fallback for the MCP shared secret. Use **Configure MCP Security** to store new tokens in SecretStorage. Browser clients must send it in the `X-OCR-MCP-Token` header.
    * **Type**: `string`
    * **Default**: `""`
* `ollama-code-review.mcp.allowWriteTools`: Allow MCP file write/delete tools, `set_commit_message`, and agent job lifecycle mutations; requires a token.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.mcp.allowExternalRepositories`: Allow Semble repositories outside the open workspace.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.contentstack`: Configure Contentstack Schema Validation (F-032). When enabled, validates Contentstack CMS field names in code against actual Content Type schemas and injects findings into the AI review prompt.
    * `enabled`: Enable Contentstack schema validation during reviews (default: `false`)
    * `schemaSource`: Where to load schemas — `local` (JSON export file) or `api` (Contentstack Management API) (default: `local`)
    * `apiKey`: Contentstack Stack API key (required when `schemaSource` is `api`)
    * `managementToken`: Contentstack Management Token (required when `schemaSource` is `api`)
    * `apiHost`: Contentstack API host URL (default: `"https://api.contentstack.io"`). Use region-specific URLs for EU/Azure stacks.
    * `localSchemaPath`: Path to local JSON schema export file, relative to workspace root (default: `".contentstack/schema.json"`)
    * `maxContentTypes`: Maximum number of content type schemas to inject per review prompt (default: `5`, range: 1–20)

* `ollama-code-review.autoReview`: Configure Auto-Review on Save (F-043). When enabled, files are silently reviewed by the AI in the background after each save.
    * `enabled`: Enable background AI review on every file save (default: `false`)
    * `debounceMs`: Milliseconds to wait after the last save before triggering a review (default: `3000`, min: `500`)
    * `minSeverity`: Only notify for findings at or above this severity level — `critical`, `high`, `medium`, or `low` (default: `"high"`)
    * `excludePatterns`: Array of glob patterns for files to skip (default: node_modules, test files, dist, build)
    * `showAnnotations`: Apply inline editor annotations after each auto-review (default: `true`)
    * `notifyOnFindings`: Show a pop-up notification when relevant findings are found (default: `true`)

* `ollama-code-review.copyFunction`: Configure the "Copy Function with Imports" feature.
    * `maxDepth`: Maximum recursion depth for following imports (default: `3`)
    * `followImports`: Whether to resolve and include imported modules (default: `true`)
    * `includeTypes`: Whether to include type definitions for TypeScript files (default: `true`)
    * `excludePatterns`: Glob patterns to ignore during import resolution (default: `node_modules`, etc.)
* `ollama-code-review.mcp.restartMcp`: If `true`, the MCP server is automatically restarted when relevant settings change.
    * **Type**: `boolean`
    * **Default**: `false`
* `ollama-code-review.agentPersistence`: Configure local agentic history persistence.
    * `enabled`: Save terminal agent jobs and successful benchmark evaluation runs in VS Code global storage; generated fix content is omitted and active or `approval_required` jobs are not restored (default: `false`)

You can configure these by opening the Command Palette (`Ctrl+Shift+P`) and searching for `Preferences: Open User Settings (JSON)`.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for package manager ownership, install commands, CI checks, and release guidance. [TESTING.md](TESTING.md) documents test suite ownership and exclusions.

## Support the Project
If you find this extension useful, please consider supporting its development!

[![ko-fi](https://storage.ko-fi.com/cdn/kofi1.png)](https://ko-fi.com/nguyenbavinh)

**Enjoy!**
