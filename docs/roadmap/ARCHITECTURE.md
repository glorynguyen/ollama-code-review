# Architecture Decision Records

> **Document Version:** 3.0.0
> **Last Updated:** 2026-12-23

This document captures architectural decisions for future features. Each decision follows the ADR format for clarity and traceability.

---

## Table of Contents

- [Current Module Map](#current-module-map)
- [ADR-001: Agent Architecture](#adr-001-agent-architecture)
- [ADR-002: Local vs Cloud Processing](#adr-002-local-vs-cloud-processing)
- [ADR-003: Data Storage Strategy](#adr-003-data-storage-strategy)
- [ADR-004: GitHub Integration Approach](#adr-004-github-integration-approach)
- [ADR-005: RAG Implementation](#adr-005-rag-implementation)
- [ADR-006: Provider Abstraction Layer](#adr-006-provider-abstraction-layer)
- [ADR-007: Streaming Architecture](#adr-007-streaming-architecture)
- [ADR-008: Sidebar Chat Architecture](#adr-008-sidebar-chat-architecture)

---

## Current Module Map

The ADRs below preserve their original decision context. The current implementation is organized as follows:

- `src/commands/index.ts` is the command composition root.
- `src/commands/providerClients.ts` is the public provider API compatibility barrel and contains `checkActiveModels()`.
- `src/commands/providerMetrics.ts`, `providerModelUtils.ts`, `cloudProviderClients.ts`, `chatClients.ts`, and `streamingClients.ts` contain the provider implementations by responsibility.
- `src/providers/` contains the `ModelProvider` registry and provider classes.
- `src/core/` contains VS Code-independent review domain logic for finding identity, verification command resolution, Agent Handoff, and verified agent loops.
- `src/agentHandoff.ts` and `packages/cli/src/handoff.ts` are runtime adapters that consume the shared core.
- `src/core/agentLoop.ts` orchestrates generate, verify, approval, apply, and optional post-apply verification callbacks; `src/agent/verifiedFixLoop.ts` adapts verification to a caller-provided candidate workspace without applying changes itself.
- `src/core/agentJobs.ts` adds the job lifecycle and explicit approval/cancellation operations, with an optional `AgentJobStore` for terminal-only persistence. `src/agent/jobRuntime.ts` connects host-provided generate/apply callbacks to the existing verification adapter. `src/agent/persistence.ts` provides file-backed terminal job and evaluation-run storage without generated fix content.
- `src/agent/vsCodeJobRuntime.ts` is the production VS Code adapter, and `src/agent/candidateWorkspace.ts` creates bounded temporary candidate copies without following symlinks or copying `.git`. The composition root injects this manager into MCP; generation does not edit the source, pre-apply verification runs in the candidate, apply requires approval plus a fresh-source check, and optional post-apply verification runs in a fresh candidate copy of the already-applied source.
- `src/mcp/jobHttpApi.ts` provides an opt-in HTTP job transport bound to `127.0.0.1` with token authentication. `src/mcp/tools/jobTools.ts` provides MCP job tools; create, approve, deny, and cancel require `mcp.allowWriteTools` and are checked again at invocation time.
- `src/core/ciRemediation.ts` converts actionable SARIF results into workspace-anchored agent findings, while `src/agent/ciRemediation.ts` bounds creation of the resulting jobs and loads their status. `src/core/ciRemediationStatus.ts` aggregates lifecycle, pre-apply verification, and post-apply verification counts and renders a Markdown CI summary. `src/core/ciRemediationFeedback.ts` adds read-only feedback analysis grouped by finding ID: failure-stage classification, bounded `retry_with_approval` versus `manual_review` recommendations, and recovery metrics from later applied jobs. `AgentJobManager.retryJob` explicitly creates a linked retry with `retryOf`/`attempt`, limited to the latest CI pre-apply verification failure and two attempts; it reuses verification and approval and never persists generated fix content or passes raw verification output to generation. The MCP `create_ci_remediation_jobs`, write-gated `retry_agent_job`, and read-only `get_ci_remediation_status` tools, plus authenticated `POST /api/agent/ci-remediation`, `POST /api/agent/ci-remediation/status`, and `POST /api/agent/jobs/:id/retry` routes, reuse the same verified job manager and approval lifecycle. `packages/cli/src/ciRemediation.ts` and `ciRemediationCli.ts` provide a loopback-only CLI client for the same create/status/retry contract; it requires `OCR_MCP_TOKEN`, supports explicit `--retry-job`, and never automatically approves jobs or performs external side effects.
- `src/core/observability.ts` computes job lifecycle and weighted evaluation metrics from benchmark summaries. `src/analytics/observabilityHtml.ts` renders the transport-independent HTML dashboard. Hosts provide evaluation history through `getEvaluationRuns`; the VS Code host can supply `AgentFileStore` when persistence is enabled.
- `src/analytics/trendAlerts.ts` computes rolling same-repo/branch review baselines, excludes the current review, requires prior samples, and warns only when the raw-average score drop is strictly greater than the configured threshold. `src/analytics/trendAlertService.ts` integrates local VS Code warnings after scores are stored, while `src/analytics/dashboard.ts` renders a 7-day inline-SVG sparkline. `src/notifications/index.ts` sends aggregate-only Slack/Teams trend notifications only when `trendAlerts.externalNotifications` is explicitly enabled and the corresponding webhooks are configured.
- `src/core/regressionTriage.ts` combines bounded CI feedback with optional aggregate trend evidence into a read-only triage plan with strict threshold handling, root-cause hypotheses, and recommended actions. `src/agent/regressionTriage.ts` selects bounded finding history through `AgentJobManager`; `src/mcp/tools/regressionTriageTools.ts` exposes `get_regression_triage`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/regression-triage`. The planner never calls AI, executes commands, or changes files; retry recommendations still require the existing write-gated approval flow.
- `src/core/testFirstLoop.ts` adds an opt-in test-first job loop: generate and scan a regression test, require a failing pre-fix candidate run, generate and verify a fix, require a passing post-fix candidate run, then request approval before source and test apply. `src/agent/vsCodeJobRuntime.ts` stages test artifacts only in disposable candidates with stale-file checks and writes approved test changes afterward. `create_test_first_job` is write-gated through MCP, with authenticated `POST /api/agent/test-first`; duplicate active jobs and ordinary retries of test-first CI jobs are blocked, and persisted evidence contains metadata only.
- `src/core/reviewFeedbackOptimizer.ts` converts bounded aggregate lifecycle, benchmark, and CI feedback signals into prioritized read-only recommendations with minimum-sample thresholds, model-comparison safeguards, and benchmark/manual-review validation. `src/mcp/tools/reviewFeedbackOptimizerTools.ts` exposes `optimize_review_feedback`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/review-feedback`; adapters such as `toLifecycleFeedbackSignal`, `toReviewBenchmarkSignal`, and `toReviewCiFeedbackSignal` keep raw review and benchmark-case content out of plans. No configuration is mutated.
- `src/core/reviewChangeSimulator.ts` compares a baseline with bounded candidate aggregate benchmark signals using signed recall, false-positive, anchor-accuracy, and average-score deltas. It requires minimum evidence on both sides, promotes only meaningful improvements without material quality regression, bounds output, and routes insufficient evidence or regressions to manual review. `src/mcp/tools/reviewChangeSimulatorTools.ts` exposes `simulate_review_change`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/review-change-simulator`; `toReviewChangeSignal` adapts benchmark summaries without retaining cases or raw content. No configuration is mutated.
- `src/core/reviewRolloutPlanner.ts` reuses the simulator inputs, recomputes the selected candidate decision, and builds a dry-run canary plan with bounded sample size, canary percentage, interval/max-run schedule, and rollback thresholds. `src/mcp/tools/reviewRolloutPlannerTools.ts` exposes `plan_review_rollout`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/review-rollout`. Plans never call providers, schedule work, mutate configuration, push, or deploy; live benchmark and rollout require explicit approval.
- `src/core/reviewKnowledgeSteward.ts` converts bounded aggregate lifecycle, benchmark, CI, and pattern signals into read-only knowledge/rule recommendations with stable-ID deduplication, minimum evidence thresholds, and separate benchmark/manual-review validation. `src/mcp/tools/reviewKnowledgeStewardTools.ts` exposes `steward_review_knowledge`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/knowledge-steward`. Inputs and outputs exclude raw review, finding, diff, benchmark-case, verification, knowledge YAML, and rule content; no files or configuration are changed.
- `src/core/reviewLoopOrchestrator.ts` coordinates feedback, simulation, rollout, and knowledge stages using the existing planners and aggregate inputs. It emits dependency metadata, skips downstream stages after a `manual_review` stage, preserves combined validation, and never creates jobs or executes provider/file/configuration/push/deploy actions. `src/mcp/tools/reviewLoopOrchestratorTools.ts` exposes `orchestrate_review_loop`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/review-loop`; remediation and test-first execution remain in separate approval flows.
- `src/core/remediationWorkflowOrchestrator.ts` coordinates bounded CI/test-first job history through triage, remediation, verification, and optional rollout-evaluation stages. `src/agent/remediationWorkflowOrchestrator.ts` selects job IDs/finding history through `AgentJobManager`; `src/mcp/tools/remediationWorkflowOrchestratorTools.ts` exposes `orchestrate_remediation_workflow`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/remediation-workflow`. Inputs and outputs are limited to stable IDs, lifecycle/failure-stage labels, aggregate counts, dependencies, and approval metadata; raw SARIF, findings, fixes, verification output, complete jobs, and complete triage feedback are excluded. Manual-review, approval, pending, and cancellation gates block downstream work, and no stage creates jobs, retries, applies, executes verification, pushes, or deploys.
- `src/core/reviewRolloutEvaluator.ts` evaluates aggregate canary outcomes against a normalized baseline with stable run/job/finding/candidate IDs, planned sample minimums, F-065 rollback thresholds, and floating-point-safe comparisons. It emits `continue`, `promote`, `rollback_review`, `manual_review`, or `insufficient_evidence` recommendations with benchmark/manual validation. `src/mcp/tools/reviewRolloutEvaluatorTools.ts` exposes `evaluate_review_rollout`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/review-rollout-evaluation`. Raw benchmark cases, review content, fixes, verification output, and complete jobs are excluded; no promotion, rollback, provider run, configuration change, push, or deploy is executed.
- `src/core/remediationOutcomeLearner.ts` learns from bounded CI/test-first job history through `src/agent/remediationOutcomeLearner.ts`, aggregating failure stages, attempts, recovery, red/green test-first evidence, and verification counts by stable finding/job IDs. `src/mcp/tools/remediationOutcomeLearnerTools.ts` exposes `learn_remediation_outcomes`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/remediation-outcome-learner`. Patterns require at least two findings and a 50% recovery threshold; retry remains bounded to two attempts and approval/cancellation/manual-review gates are preserved. Inputs are job IDs only; raw SARIF, findings, fixes, verification output, and complete jobs are excluded, and no action is executed.
- `src/core/reviewOutcomeKnowledgeLoop.ts` converts bounded aggregate F-070/F-066 outcome patterns into read-only knowledge/rule recommendations through `buildReviewKnowledgeSteward`. `src/mcp/tools/reviewOutcomeKnowledgeLoopTools.ts` exposes `learn_review_outcome_knowledge`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/outcome-knowledge-loop`. It preserves stable pattern/finding/job references, file glob/category targets, existing-knowledge deduplication, benchmark/manual-review validation, raw recovery-rate gates, and derived manual review for incomplete test-first/post-apply evidence. Raw jobs, SARIF, findings, fixes, verification output, and review content are excluded; no knowledge, rule, configuration, job, push, or deploy action is executed.
- `src/core/safetyGovernor.ts` and `src/agent/safetyGovernor.ts` implement F-072 read-only retry, test-first, apply, and rollout governance. `src/mcp/tools/safetyGovernorTools.ts` exposes `govern_review_safety`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/safety-governor`. The adapter loads bounded CI/test-first history through `AgentJobManager`; actions use stable IDs and aggregate usage. Decisions preserve the two-attempt retry gate, F-070 test-first evidence, apply approval/verification gates, verified-applied dependencies, cancellation/manual-review states, and F-069 rollout promotion/run/sample budgets. Raw jobs, SARIF, findings, fixes, verification output, and review content are excluded; no action is executed.
- `src/core/evidenceGraph.ts` and `src/agent/evidenceGraph.ts` implement F-073 read-only lineage across review findings, remediation jobs, verification, rollout runs, and knowledge recommendations. `src/mcp/tools/evidenceGraphTools.ts` exposes `trace_review_evidence`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/evidence-graph`. The adapter loads bounded CI/test-first history through `AgentJobManager`; transports accept stable IDs and aggregate rollout/knowledge DTOs. Nodes use namespaced stable IDs with deterministic edges, aggregate status/metrics, dependencies, and approval/validation metadata. Bounds are 20 jobs, 20 rollouts, 20 knowledge recommendations, 100 nodes, and 200 edges; missing linkage becomes `manual_review`, empty history is `partial`, and raw jobs, SARIF, findings, fixes, verification output, benchmark cases, and review content are excluded. No graph node or edge is executed.
- `src/core/decisionAudit.ts` and `src/agent/decisionAudit.ts` implement F-074 read-only decision auditing over sanitized F-072 safety plans and F-073 evidence graphs. `src/mcp/tools/decisionAuditTools.ts` exposes `audit_review_decisions`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/decision-audit`. The adapter shares bounded job/finding references across both planners and returns aggregate action decisions, reason categories, approval/dependency/evidence bottlenecks, manual-review groups, and per-kind evidence summaries. Output is capped at 20 bottlenecks and 20 manual-review groups with omitted counts; raw reason texts, complete jobs, graph nodes, and graph payloads are excluded. No action, rollout, knowledge change, push, or deploy is executed.
- `src/core/remediationPlaybook.ts` and `src/agent/remediationPlaybook.ts` implement F-075 read-only remediation playbooks from bounded job history and aggregate F-070/F-071 outcome patterns. `src/mcp/tools/remediationPlaybookTools.ts` exposes `plan_remediation_playbook`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/remediation-playbook`. The adapter derives canonical patterns through `buildRemediationOutcomeLearning` and `buildReviewOutcomeKnowledgeLoop`, deduplicates finding references, and requires the latest referenced job to be verified applied before rollout evaluation. Core emits at most five test-first, verify, retry, apply, or rollout-evaluation steps with stable IDs, dependencies, validation, and `approvalRequired: true`; omitted patterns/steps are counted. Raw jobs, SARIF, findings, fixes, verification output, benchmark cases, and review content are excluded. No job, retry, verification, apply, rollout, push, or deploy is executed.
- `src/core/remediationRiskScore.ts` and `src/agent/remediationRiskScore.ts` implement F-076 read-only remediation risk scoring over F-070 findings and F-075 playbook steps. `src/mcp/tools/remediationRiskScoreTools.ts` exposes `score_remediation_risk`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/remediation-risk`. The adapter reuses bounded F-075 job selection and pattern derivation, then scores aggregate failure-stage, attempt, recovery, verification, test-first/post-apply, dependency, validation, and approval evidence on a 0–100 scale. Outputs are ranked stable IDs with risk bands, reason categories, aggregate counts, dependencies, validation, and approval metadata; input patterns are capped at 30 and ranked items at 20 with omitted counts. Raw jobs, SARIF, findings, fixes, verification output, benchmark cases, raw reasons, and review content are excluded. No action is executed.
- `src/core/remediationPortfolioPlanner.ts` and `src/agent/remediationPortfolioPlanner.ts` implement F-077 read-only remediation portfolio planning over risk-scored F-075 playbook steps. `src/mcp/tools/remediationPortfolioPlannerTools.ts` exposes `plan_remediation_portfolio`, and `src/mcp/jobHttpApi.ts` exposes authenticated `POST /api/agent/remediation-portfolio`. The adapter maps F-076 playbook items with `stepType` into candidates and the core selects at most five dependency-ready steps by risk rank, separating manual-review and blocked candidates. Selections include stable IDs, risk bands, attempt/run/job budget usage, dependencies, validation, and approval metadata; input candidates are capped at 30 and omitted counts are reported. Raw jobs, SARIF, findings, fixes, verification output, benchmark cases, raw reasons, and review content are excluded. No action is executed.
- Webview behavior remains in `src/setupGuide.ts`, `src/release/releaseWebviewPanel.ts`, `src/chat/sidebarProvider.ts`, and `src/reviewProvider.ts`.
- Their HTML templates are separated into `src/setupGuideHtml.ts`, `src/release/releaseWebviewHtml.ts`, `src/chat/sidebarHtml.ts`, and `src/reviewPanelHtml.ts`.

### Verified Agent Job Transports

The HTTP adapter exposes these job routes under `/api/agent/jobs`:

- `POST /` creates a job from `finding` and `candidateWorkspaceRoot`.
- `GET /` lists jobs; `GET /:id` returns one job.
- `POST /:id/approve`, `POST /:id/deny`, and `POST /:id/cancel` control the lifecycle.
- `POST /:id/retry` creates an explicit bounded retry for an eligible CI pre-apply verification failure.

`POST /api/agent/ci-remediation` creates bounded jobs from SARIF using `sarif`, `candidateWorkspaceRoot`, and optional `maxJobs`/`includeNotes` fields. `POST /api/agent/ci-remediation/status` accepts `jobIds` and returns the aggregate status, read-only feedback recommendations/recovery metrics, and Markdown summary without changing jobs. `POST /api/agent/jobs/:id/retry` explicitly creates one bounded linked retry for an eligible CI pre-apply verification failure; it requires the same token and candidate workspace resolution, and the new job still requires approval before apply.

Observability is available at `GET /api/agent/observability` (JSON snapshot) and `GET /api/agent/observability/dashboard` (HTML). MCP exposes the same snapshot through the read-only `get_agent_observability` tool. Metrics include job status/duration, pre-apply and post-apply verification outcomes, approval and apply-failure rates, weighted recall, false-positive rate, anchor accuracy, and per-model evaluation history.

The standalone HTTP server is opt-in and binds only to `127.0.0.1`. Every job, CI remediation/status, and observability route requires `X-OCR-MCP-Token` or a Bearer token. Candidate workspace paths must be resolved by the host callback before a job starts. The default manager is in-memory; when the VS Code host enables `agentPersistence.enabled`, `AgentFileStore` persists terminal jobs and evaluation runs in global storage without generated fix content, and active or `approval_required` jobs are not restored. The production VS Code adapter supplies AI generation, the approval-gated apply edit, and optional post-apply verification in a fresh candidate copy, while other hosts must provide their own safe callbacks.

### Benchmark History and Schedules

`packages/cli/src/benchmarkHistory.ts` stores up to 50 live benchmark reports, selects the latest baseline matching model/provider/prompt version, and adapts reports to the observability metrics. `packages/cli/src/benchmarkSchedule.ts` validates schedule manifests and computes due/next-run plans without executing providers. `benchmark:schedule` is a dry-run CLI. `ci-templates/github-actions-benchmark.yml` is a disabled template: its job requires `ENABLE_LIVE_BENCHMARK=true`, and its cron block must remain commented until a paid run is explicitly approved.

---

## ADR-001: Agent Architecture

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted (implemented in v4.2.0) |
| **Date** | 2025-01-29 |
| **Related Features** | F-007, F-008 |

### Context

The current extension performs single-pass reviews. To improve review quality, we want to implement a multi-step agentic workflow that gathers context and performs deeper analysis.

### Decision

Implement a **step-based agent orchestrator** with the following characteristics:

1. **Sequential Steps** - Each step completes before the next begins
2. **Typed Interfaces** - Clear input/output contracts between steps
3. **Interruptible** - User can cancel between steps
4. **Observable** - Progress reported to UI
5. **Fallback** - Graceful degradation if steps fail

### Architecture

```typescript
// src/agent/types.ts
interface AgentStep<TInput, TOutput> {
  name: string;
  execute(input: TInput, context: AgentContext): Promise<TOutput>;
  onProgress?(progress: number, message: string): void;
}

interface AgentContext {
  cancellationToken: CancellationToken;
  config: AgentConfig;
  cache: Map<string, unknown>;
  emit(event: AgentEvent): void;
}

// src/agent/orchestrator.ts
class AgentOrchestrator {
  private steps: AgentStep<unknown, unknown>[];

  async run(diff: string): Promise<ReviewResult> {
    let context = this.createContext();
    let state = { diff };

    for (const step of this.steps) {
      if (context.cancellationToken.isCancellationRequested) {
        throw new AgentCancelledError();
      }

      context.emit({ type: 'step-start', step: step.name });
      state = await step.execute(state, context);
      context.emit({ type: 'step-complete', step: step.name });
    }

    return state as ReviewResult;
  }
}
```

### Alternatives Considered

1. **Parallel Steps** - Rejected: Dependencies between steps make this complex
2. **Event-Driven** - Rejected: Overkill for sequential workflow
3. **Single Function** - Rejected: Hard to test and extend

### Consequences

**Positive:**
- Easy to add/remove/reorder steps
- Clear testability boundaries
- Progress tracking straightforward

**Negative:**
- Sequential execution may be slower
- State management complexity

---

## ADR-002: Local vs Cloud Processing

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted (implemented differently — see note) |
| **Date** | 2025-01-29 |
| **Updated** | 2026-02-17 |
| **Related Features** | All, S-001 |

### Context

The extension supports both local Ollama models and cloud APIs. We need a consistent strategy for handling both, including fallback behavior.

### Implementation Note (2026-02-17)

The multi-provider support was implemented in v1.10–v1.16 using **per-provider function pairs** (`isXxxModel()` + `callXxxAPI()`) in `src/extension.ts` rather than the formal `ModelProvider` interface proposed below. This works well for 7 providers but the proposed abstraction may become valuable if more providers are added or if the agent system (F-007) requires a unified interface.

### Original Decision

Implement a **provider abstraction** that unifies local and cloud processing:

```typescript
// src/providers/types.ts
interface ModelProvider {
  name: string;
  isAvailable(): Promise<boolean>;
  generate(prompt: string, options: GenerateOptions): Promise<string>;
  chat(messages: Message[], options: ChatOptions): AsyncGenerator<string>;
  embed?(text: string): Promise<number[]>;
}

// src/providers/ollama.ts
class OllamaProvider implements ModelProvider { ... }

// src/providers/claude.ts
class ClaudeProvider implements ModelProvider { ... }

// src/providers/cloud.ts
class CloudProvider implements ModelProvider { ... }

// src/providers/index.ts
class ProviderManager {
  private providers: Map<string, ModelProvider>;

  async getProvider(modelId: string): Promise<ModelProvider> {
    const provider = this.resolveProvider(modelId);

    if (!await provider.isAvailable()) {
      return this.getFallbackProvider();
    }

    return provider;
  }
}
```

### Fallback Strategy

```
1. Try requested provider
2. If unavailable → try cloud fallback
3. If cloud unavailable → show error with setup instructions
```

### Consequences

**Positive:**
- Consistent API regardless of backend
- Easy to add new providers
- Graceful degradation

**Negative:**
- Abstraction overhead
- Provider-specific features may be hidden

---

## ADR-003: Data Storage Strategy

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted (implemented differently — JSON files, no SQLite) |
| **Date** | 2025-01-29 |
| **Updated** | 2026-02-21 |
| **Related Features** | F-009, F-011, F-012 |

### Context

Several features require persistent storage: analytics, RAG vectors, knowledge base. We need a strategy that works across platforms and respects VS Code conventions.

### Decision

Use **SQLite** for structured data and **file system** for large content:

```
~/.vscode/extensions/ollama-code-review/
├── data/
│   ├── analytics.db      # SQLite: review history, metrics
│   ├── vectors.db        # SQLite: RAG embeddings
│   └── cache/            # File system: cached responses
└── knowledge/            # File system: knowledge base entries
```

#### Storage Locations

| Data Type | Storage | Reason |
|-----------|---------|--------|
| Analytics | SQLite | Structured queries, aggregations |
| Vectors | SQLite | Efficient similarity search with extensions |
| Knowledge | Files | Git-friendly, human-readable |
| Cache | Files | Easy cleanup, size management |

#### SQLite Setup

Use `better-sqlite3` for synchronous operations (simpler in extension context):

```typescript
// src/storage/database.ts
import Database from 'better-sqlite3';

export function getDatabase(name: string): Database.Database {
  const dbPath = path.join(context.globalStoragePath, 'data', `${name}.db`);
  ensureDirectory(path.dirname(dbPath));

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL'); // Better concurrency
  return db;
}
```

### Alternatives Considered

1. **VS Code Memento** - Rejected: Limited to JSON, poor for large data
2. **IndexedDB** - Rejected: Not available in extension host
3. **External Database** - Rejected: Adds deployment complexity

### Consequences

**Positive:**
- Full SQL capabilities
- Good performance
- No external dependencies

**Negative:**
- Binary dependency (`better-sqlite3`)
- Platform-specific builds needed

---

## ADR-004: GitHub Integration Approach

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted (implemented in v3.3.0) |
| **Date** | 2025-01-29 |
| **Related Features** | F-004, F-010, F-015 |

### Context

We need to integrate with GitHub for PR reviews. We must decide on authentication strategy and API approach.

### Decision

Support **multiple authentication methods** with graceful degradation:

#### Authentication Priority

1. **GitHub CLI (`gh`)** - Best UX, already authenticated
2. **VS Code GitHub Extension** - If user has it
3. **Personal Access Token** - Fallback, stored in settings

```typescript
// src/github/auth.ts
async function getGitHubAuth(): Promise<Octokit | null> {
  // Try GitHub CLI first
  const ghToken = await tryGetGhCliToken();
  if (ghToken) return new Octokit({ auth: ghToken });

  // Try VS Code GitHub extension
  const session = await vscode.authentication.getSession('github', ['repo'], { createIfNone: false });
  if (session) return new Octokit({ auth: session.accessToken });

  // Fall back to stored token
  const storedToken = config.get<string>('github.token');
  if (storedToken) return new Octokit({ auth: storedToken });

  return null;
}

async function tryGetGhCliToken(): Promise<string | null> {
  try {
    const { stdout } = await exec('gh auth token');
    return stdout.trim();
  } catch {
    return null;
  }
}
```

#### Comment Posting Strategy

Map AI review findings to GitHub PR comments:

```typescript
interface ReviewFinding {
  severity: 'critical' | 'high' | 'medium' | 'low';
  message: string;
  file?: string;
  line?: number;
  suggestion?: string;
}

// Convert to GitHub review comment
function toGitHubComment(finding: ReviewFinding): ReviewComment {
  const body = finding.suggestion
    ? `${finding.message}\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``
    : finding.message;

  return {
    path: finding.file,
    line: finding.line,
    body: body,
  };
}
```

### Consequences

**Positive:**
- Seamless auth for `gh` users
- Works with existing VS Code GitHub users
- Manual token as fallback

**Negative:**
- Multiple code paths for auth
- Dependency on external tools

---

## ADR-005: RAG Implementation

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted (implemented in v5.0.0 — JSON vector store, not SQLite) |
| **Date** | 2025-01-29 |
| **Updated** | 2026-02-21 |
| **Related Features** | F-009 |

### Context

To implement RAG (Retrieval-Augmented Generation), we need to decide on embedding strategy, vector storage, and retrieval approach.

### Decision

Use **local Ollama embeddings** with **SQLite vector search**:

#### Embedding Model

Use Ollama's `nomic-embed-text` model for embeddings:
- Runs locally (privacy)
- Good quality for code
- 768-dimensional vectors

```typescript
// src/rag/embeddings.ts
async function getEmbedding(text: string): Promise<number[]> {
  const response = await axios.post(`${endpoint}/api/embeddings`, {
    model: 'nomic-embed-text',
    prompt: text,
  });
  return response.data.embedding;
}
```

#### Vector Storage

Store vectors in SQLite with brute-force cosine similarity:

```sql
-- For small-medium codebases, brute force is fast enough
CREATE TABLE embeddings (
  id TEXT PRIMARY KEY,
  file_path TEXT,
  chunk_start INTEGER,
  chunk_end INTEGER,
  content TEXT,
  vector BLOB,  -- Stored as Float32Array
  updated_at INTEGER
);

CREATE INDEX idx_embeddings_file ON embeddings(file_path);
```

```typescript
// src/rag/vectorStore.ts
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function findSimilar(query: number[], limit = 5): Promise<SearchResult[]> {
  const all = db.prepare('SELECT * FROM embeddings').all();
  const scored = all.map(row => ({
    ...row,
    score: cosineSimilarity(query, deserializeVector(row.vector)),
  }));
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
```

#### Chunking Strategy

Split code into semantic chunks:

```typescript
// src/rag/chunker.ts
interface Chunk {
  content: string;
  startLine: number;
  endLine: number;
  type: 'function' | 'class' | 'block' | 'file';
}

function chunkCode(code: string, language: string): Chunk[] {
  // Use tree-sitter or simple heuristics
  // Target: 100-500 tokens per chunk
  // Overlap: 10% for context continuity
}
```

### Scaling Considerations

For large codebases (>10k files), consider:
1. **Lazy indexing** - Index on first access
2. **Incremental updates** - Only re-index changed files
3. **External vector DB** - Option to use Qdrant/Chroma

### Alternatives Considered

1. **Cloud embeddings (OpenAI)** - Rejected: Privacy, cost
2. **Dedicated vector DB** - Rejected: Extra dependency for MVP
3. **FAISS** - Rejected: Complex build, not needed for scale

### Consequences

**Positive:**
- Fully local operation
- Simple implementation
- No external services

**Negative:**
- Slower for large codebases
- Limited to available Ollama models

---

## ADR-006: Provider Abstraction Layer

| Attribute | Value |
|-----------|-------|
| **Status** | Proposed |
| **Date** | 2026-02-21 |
| **Related Features** | F-025, F-022, F-021, F-024 |

### Context

The extension has grown to 8 AI providers, each implemented as a pair of functions (`isXxxModel()` + `callXxxAPI()`) in the monolithic `extension.ts`. Adding streaming (F-022), sidebar chat (F-021), and inline edit (F-024) requires a consistent interface for generate, stream, chat, and embed operations. The current approach of adding `if/else` branches for each provider in every call site doesn't scale.

### Decision

Extract all providers into a **`ModelProvider` interface** with a **`ProviderRegistry`**:

```typescript
// src/providers/types.ts
interface ModelProvider {
  name: string;
  isMatch(model: string): boolean;
  isAvailable(): Promise<boolean>;
  generate(prompt: string, options: GenerateOptions): Promise<string>;
  stream(prompt: string, options: GenerateOptions): AsyncGenerator<string>;
  chat(messages: ChatMessage[], options: ChatOptions): AsyncGenerator<string>;
  embed?(text: string): Promise<number[]>;
  getMetrics(): PerformanceMetrics;
}

// src/providers/registry.ts
class ProviderRegistry {
  register(provider: ModelProvider): void;
  resolve(model: string): ModelProvider;  // throws if no match
  listAvailable(): Promise<ModelProvider[]>;
}
```

Each provider gets its own file (`src/providers/ollama.ts`, `src/providers/claude.ts`, etc.) implementing the full interface. The `generate()` method replaces today's `callXxxAPI()`. The `stream()` method is new for F-022. The `chat()` method unifies follow-up conversation support.

### Alternatives Considered

1. **Keep function pairs** — Rejected: Adding streaming requires duplicating every `callXxxAPI()` with a streaming variant, doubling the code
2. **Single generic function with strategy pattern** — Rejected: Too abstract, loses type safety for provider-specific options
3. **Use an existing LLM library (LangChain, Vercel AI SDK)** — Rejected: Adds heavy dependency, VS Code extension should stay lightweight

### Consequences

**Positive:**
- Single call site for all AI operations: `registry.resolve(model).generate(prompt)`
- Streaming, chat, and embedding become first-class operations on every provider
- New providers added by implementing one class and registering it
- Testable: each provider can be mocked independently

**Negative:**
- Initial refactor touches all command handlers
- Provider-specific quirks (HF retry on 503, Gemini's custom format) must be handled within each class

---

## ADR-007: Streaming Architecture

| Attribute | Value |
|-----------|-------|
| **Status** | Proposed |
| **Date** | 2026-02-21 |
| **Related Features** | F-022, F-021, F-024 |

### Context

All current API calls wait for the full response before displaying anything. Streaming is needed for sidebar chat (F-021) and inline edit (F-024) to feel responsive. All 8 providers support streaming via SSE or newline-delimited JSON.

### Decision

Implement streaming using **`AsyncGenerator<string>`** as the universal interface:

```typescript
// Provider implementation (example: OpenAI-compatible SSE)
async *stream(prompt: string, options: GenerateOptions): AsyncGenerator<string> {
  const response = await axios.post(url, body, {
    responseType: 'stream',
    signal: options.abortSignal,
  });

  for await (const chunk of parseSSE(response.data)) {
    yield chunk.choices[0].delta.content ?? '';
  }
}

// Consumer (webview rendering)
const generator = provider.stream(prompt, { abortSignal: controller.signal });
for await (const token of generator) {
  webview.postMessage({ type: 'stream-chunk', content: token });
}
webview.postMessage({ type: 'stream-done' });
```

The webview side uses a `StreamRenderer` that incrementally parses markdown using `marked.js` with a growing buffer and updates the DOM after each chunk (debounced to 50ms for performance).

### SSE Parsing

A shared `parseSSE()` function handles the common `data: {...}\n\n` format used by most providers. Provider-specific formats (Ollama's NDJSON, Gemini's endpoint) are handled in their respective provider classes.

### Cancellation

`AbortController` is passed to the HTTP request. When the user clicks "Stop" in the UI, `controller.abort()` cancels both the HTTP connection and the generator.

### Alternatives Considered

1. **Web Streams API (ReadableStream)** — Rejected: `AsyncGenerator` is simpler and more idiomatic in Node.js
2. **EventEmitter** — Rejected: Generators compose better and support backpressure
3. **Callback-based** — Rejected: Harder to compose, no cancellation story

### Consequences

**Positive:**
- First token visible within 500ms
- Cancellation stops HTTP request immediately
- Same interface works for sidebar chat, review panel, and inline edit

**Negative:**
- Markdown incremental rendering is tricky (partial code blocks, tables)
- Testing streaming requires mock generators

---

## ADR-008: Sidebar Chat Architecture

| Attribute | Value |
|-----------|-------|
| **Status** | Proposed |
| **Date** | 2026-02-21 |
| **Related Features** | F-021, F-023 |

### Context

The current chat is embedded in the review webview panel — it's only available after a review and disappears when the panel closes. Phase 6 requires a persistent sidebar chat that's always available, supports `@`-context mentions, and integrates with the review workflow.

### Decision

Implement the sidebar as a **`WebviewViewProvider`** (VS Code sidebar API), not a `WebviewPanel`:

```typescript
// src/chat/sidebarProvider.ts
class ChatSidebarProvider implements vscode.WebviewViewProvider {
  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.html = this.getHtml();
    view.webview.onDidReceiveMessage(msg => this.handleMessage(msg));
  }
}

// package.json contribution
{
  "viewsContainers": {
    "activitybar": [{
      "id": "ollama-review",
      "title": "Ollama Review",
      "icon": "resources/icon.svg"
    }]
  },
  "views": {
    "ollama-review": [{
      "type": "webview",
      "id": "ollama-review.chatView",
      "name": "Chat"
    }]
  }
}
```

#### UI Technology

Start with **vanilla HTML/CSS/JS** (not React) to avoid adding a build pipeline for the webview. The review panel already uses this approach successfully. If the sidebar complexity grows, React can be introduced later.

#### State Management

- Conversation history stored in `globalState` as `ChatConversation[]`
- Each conversation has an ID, title, messages, and metadata
- Multiple conversations supported with a conversation list/selector
- Auto-title generated from first user message

#### Integration with Review Panel

The existing review panel gains a "Discuss in Chat" button that:
1. Opens the sidebar
2. Creates a new conversation with the review content as system context
3. User can ask follow-up questions in the persistent sidebar

### Alternatives Considered

1. **React + Redux sidebar** — Rejected for now: adds build complexity (bundler, dev server) for marginal benefit at current scope. Can be adopted later.
2. **Reuse review panel for chat** — Rejected: panel-based UI is transient, not persistent
3. **VS Code Chat API (`vscode.chat`)** — Considered: official API for chat extensions. However, it's still evolving and may constrain customization. Worth revisiting.

### Consequences

**Positive:**
- Persistent chat always accessible from activity bar
- Conversation history survives across sessions
- Clean separation from review panel
- Low dependency footprint (no React/Redux)

**Negative:**
- Vanilla JS for complex UI is more verbose than React
- Message passing between extension host and webview requires careful protocol design

---

## Future ADRs (Placeholder)

The following ADRs will be written as features are implemented:

- **ADR-009**: @-Context Provider Registry (F-023)
- **ADR-010**: Inline Edit Diff Rendering (F-024)
- **ADR-011**: extension.ts Decomposition Strategy (F-027)
- **ADR-012**: Testing Strategy

---

## ADR Template

```markdown
## ADR-XXX: [Title]

| Attribute | Value |
|-----------|-------|
| **Status** | Proposed / Accepted / Deprecated / Superseded |
| **Date** | YYYY-MM-DD |
| **Related Features** | F-XXX |

### Context

[Why is this decision needed?]

### Decision

[What is the decision?]

### Alternatives Considered

[What other options were evaluated?]

### Consequences

**Positive:**
- [Benefits]

**Negative:**
- [Drawbacks]
```
