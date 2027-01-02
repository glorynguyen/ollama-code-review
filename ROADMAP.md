# 🗺️ Ollama Code Review — Feature Roadmap

> **Current version:** v7.14.0 | **Last updated:** 2026-12-23

---

## ✅ Current Feature Inventory

| # | Feature | Since |
|---|---------|-------|
| F-001 | Review Profiles & Presets (general, security, performance, etc.) | v3.1.0 |
| F-003 | Export Options (Markdown, PDF, Gist) | v3.2.0 |
| F-004 | GitHub PR Review + post inline/summary comments | v3.3.0 |
| F-005 | Inline Code Actions (Explain, Fix, Generate Tests, Add Docs) | v1.18.0 |
| F-006 | `.ollama-review.yaml` project config file | v3.4.0 |
| F-007 | Agentic Multi-Step Reviews | v3.10.0 |
| F-008 | Multi-file Contextual Analysis (import resolution) | v3.7.0 |
| F-009 | RAG-Enhanced Reviews (vector-indexed codebase) | v3.14.0 |
| F-010 | CI/CD Integration | v3.14.0 |
| F-011 | Review History & Analytics Dashboard | v3.11.0 |
| F-012 | Team Knowledge Base (`.ollama-review-knowledge.yaml`) | v3.12.0 |
| F-013 | OpenAI-compatible Provider (LM Studio, vLLM, LocalAI, Groq…) | v3.5.0 |
| F-014 | Pre-Commit Guard (install/uninstall git hook) | v3.6.0 |
| F-015 | GitLab MR + Bitbucket PR integrations | v3.13.0 |
| F-016 | Review Quality Score (status bar badge) | v3.9.0 |
| F-017 | Compliance Profiles (OWASP, PCI-DSS, GDPR, HIPAA, SOC2, NIST) | v3.8.0 |
| F-018 | Notifications (Slack, Teams, Discord) | v3.9.0 |
| F-019 | Batch Review | v3.9.0 |
| F-020 | Mermaid Architecture Diagram Generator | v3.10.0 |
| F-022 | Streaming Responses | v3.15.0 |
| F-023 | `@`-context mentions in sidebar chat | v3.18.0 |
| F-024 | Inline Edit Mode with streaming diff preview | v3.21.0 |
| F-026 | Rules Directory (`.ollama-review/rules/`) | v3.15.0 |
| F-028 | Semantic Version Bump Advisor | v3.22.0 |
| F-029 | Review Annotations — inline editor decorations | v3.23.0 |
| F-030 | Multi-Model Review Comparison | v3.24.0 |
| F-031 | Review Findings Explorer (sidebar tree view) | v3.25.0 |
| F-032 | Contentstack Schema Validation | v3.26.0 |
| F-033 | Quick Fix from Review Findings | v3.27.0 |
| F-042 | AI-powered Secret Scanner (Deterministic regex scan) | v3.31.0 |
| F-043 | Auto-Review on Save (background code quality monitor) | v3.34.0 |
| F-034 | Findings Severity Filter & Export | v3.41.0 |
| F-049 | Smart Review Suggestions (contextual next-step recommendations) | v3.42.0 |
| F-050 | Sitecore Layout Service Schema Validation (Experience Edge, Schema Explorer) | v3.43.0 |
| F-051 | Sitecore Route Discovery & Search (searchable route picker) | v3.44.0 |
| F-052 | Dependency Risk Review (OSV vulnerability scan) | v7.2.0 |
| F-054 | Verified Fix Loop (build/lint/test after AI fixes) | Implemented |
| F-055 | Finding Lifecycle & Learned Suppression | Implemented |
| F-056 | CI Review Gate 2.0 (SARIF, baselines, annotations) | Implemented |
| F-057 | Adaptive Review Planner | Implemented |
| F-058 | Supply Chain 2.0 (fixed versions, license policy, SBOM) | Implemented |
| F-059 | Review Quality Lab (model benchmark) | Implemented |
| F-060 | CI Remediation from SARIF (verified jobs, status tracking, post-apply verification, read-only feedback learning, explicit bounded retries, CI/CLI summaries) | Implemented |
| F-061 | Agentic Regression Triage (read-only trend + CI planning, hypotheses, bounded recommendations) | Implemented |
| F-062 | Test-first Agentic Remediation (red/green candidate tests, approval-gated source and test apply) | Implemented |
| F-063 | Agentic Review Feedback Optimizer (read-only lifecycle/benchmark/CI recommendations with validation gates) | Implemented |
| F-064 | Agentic Review Change Simulator (read-only baseline/candidate what-if analysis with ranked decisions and validation gates) | Implemented |
| F-065 | Agentic Review Rollout Planner (read-only dry-run canary plan with schedule, rollback thresholds, and approval gates) | Implemented |
| F-066 | Agentic Knowledge Steward (read-only knowledge/rule recommendations from aggregate evidence with deduplication and validation gates) | Implemented |
| F-067 | Agentic Review Loop Orchestrator (read-only multi-stage planning with dependency gates and approval boundaries) | Implemented |
| F-068 | Agentic Remediation Workflow Orchestrator (read-only CI/test-first triage, remediation, verification, and rollout evaluation with stable IDs and aggregate status) | Implemented |
| F-069 | Agentic Review Rollout Evaluator (read-only canary outcome decisions with stable IDs, minimum samples, rollback thresholds, and approval gates) | Implemented |
| F-070 | Agentic Remediation Outcome Learner (read-only outcome patterns, recovery metrics, and approval-gated retry/test-first recommendations) | Implemented |
| F-071 | Agentic Review Outcome Knowledge Loop (read-only outcome-driven knowledge/rule recommendations with deduplication and validation gates) | Implemented |
| F-072 | Agentic Review Safety Governor (read-only retry, test-first, apply, and rollout decisions with aggregate usage and dependency gates) | Implemented |
| F-073 | Agentic Review Evidence Graph (read-only lineage across review, remediation, verification, rollout, and knowledge) | Implemented |
| F-074 | Agentic Review Decision Audit (read-only aggregate decisions, bottlenecks, manual-review categories, and evidence summaries) | Implemented |
| F-075 | Agentic Remediation Playbook (read-only bounded test-first, verification, retry, apply, and rollout-evaluation steps) | Implemented |
| F-076 | Agentic Remediation Risk Score (read-only ranked 0–100 risk scores for findings and playbook steps) | Implemented |
| F-077 | Agentic Remediation Portfolio Planner (read-only dependency-aware selection of at most five remediation playbook steps) | Implemented |
| F-039 | Review Trend Alerts (rolling baselines, threshold warnings, dashboard sparkline, opt-in Slack/Teams) | Implemented |
| F-035 | File-Type Review Templates | Implemented |
| F-036 | TODO / FIXME Finder | Implemented |
| —   | Agent observability metrics | v7.13.0 |
| —   | Agent job/evaluation persistence | v7.14.0 |
| —   | Jira ticket prefix in commit messages | v3.31.0 |
| —   | Copy File with Imports (for LLM context) | v3.29.0 |
| —   | Structured Review with anchor validation | v3.29.0 |
| —   | Multi-cloud model support (Claude, Gemini, Mistral, HF, MiniMax, GLM) | various |

### Implemented features whose original proposals were stale

The following items appeared below as proposed, but are present in the current code and user documentation. They are listed here without a `Since` release because the original roadmap did not record their shipping versions:

| Feature | Current implementation |
|---------|------------------------|
| Review result caching and deduplication | Review cache settings and implementation (F-046) |
| Task-aware model recommendation and auto-selection | Model advisor and `autoSelectModel` setting (F-037) |
| Ask AI about a review finding | `askFinding` command (F-038) |
| Share a review as a GitHub Gist | Gist export and `github.gistToken` setting (F-040) |

---

## 🚀 Proposed New Features

### Theme 1 — Developer Experience

#### F-035 · Review Templates per File Type / Pattern — Implemented
**Rationale:** `.sql` files need a different prompt from `.tsx` components. Today the user has one review profile for everything.

**Implementation idea:**
- Extend `.ollama-review.yaml` with a `fileTemplates` map (glob → prompt snippet).
- Merge the matching template into the base prompt before sending.

**Complexity:** Low | **Impact:** Medium

---

#### F-036 · `@todo` / `@fixme` Finder in Staged Diff — Implemented
**Rationale:** Developers sometimes accidentally commit unresolved `TODO`, `FIXME`, or `HACK` markers. This feature would surface them as warnings before commit.

**Implementation idea:**
- Scan the staged diff for marker patterns before running the AI review.
- Attach warnings to the Pre-Commit Guard output and the findings tree.

**Complexity:** Low | **Impact:** Medium

---

### Theme 2 — AI Intelligence

#### F-039 · Review Trend Alerts (Quality Regression Detection) — Implemented
**Rationale:** The review score history is stored (F-016). Rolling aggregate alerts complement the existing per-file code-health regression guard.

**Implementation:**
- After each persisted review, compare the new score with prior reviews in the same repo/branch over a rolling window (default: 7 days), excluding the current review and requiring at least two prior samples by default.
- Show a VS Code warning only when the drop is greater than the configured percentage (default: 20%); exactly 20% does not alert.
- Add a 7-day inline-SVG sparkline to the Analytics Dashboard.
- Optionally reuse F-018 Slack/Teams webhooks only when `trendAlerts.externalNotifications` is explicitly enabled; payloads contain aggregate evidence only, never review text, findings, or diffs.

**Complexity:** Medium | **Impact:** Medium

---

### Theme 3 — Team Collaboration

#### F-053 · Team Review Scorecard (Aggregate Scores Across Team)
**Rationale:** Individual scores exist. Surfacing an aggregated view of the team's review health (avg score per author, most common finding categories) would help tech leads identify coaching opportunities.

**Implementation idea:**
- Store per-author score summaries in a shared JSON file committed to the repo (opt-in).
- Render a leaderboard in the Analytics Dashboard panel (reuse existing chart infrastructure).

**Complexity:** High | **Impact:** Medium

---



#### F-052 · Dependency Review (package.json / requirements.txt diff) — Implemented (v7.2.0)
**Rationale:** Adding or upgrading packages is a high-risk activity. When the staged diff touches dependency files, the extension could fetch CVE data for added/bumped packages and include it in the review.

**Implementation idea:**
- Detect changes to `package.json`, `requirements.txt`, `Gemfile`, `go.mod`, etc. in the diff.
- Query the [OSV API](https://api.osv.dev/v1/query) (free, no auth required) for each changed dependency.
- Prepend a "⚠️ Dependency Risk" section to the review output.

**Complexity:** Medium | **Impact:** High

---

## 📅 Suggested Priority Order

| Priority | Feature | Effort | Impact |
|----------|---------|--------|--------|
| 🟢 P4 | F-053 Team Scorecard | High | Medium |


## ✅ Recently Implemented

| Feature | What shipped |
|---------|--------------|
| F-054 Verified Fix Loop | Build/lint/test verification after AI fixes, with an evidence report |
| F-055 Finding Lifecycle | Stable fingerprints, new/recurring/resolved states, dismiss/accept-risk suppressions |
| F-056 CI Review Gate 2.0 | Structured JSON, SARIF, GitHub annotations, GitLab Code Quality, baselines |
| F-057 Adaptive Review Planner | Risk scoring and profile recommendation before review |
| F-058 Supply Chain 2.0 | Fixed-version guidance, license policy findings, CycloneDX SBOM export |
| F-059 Review Quality Lab | Recall, false-positive, anchor accuracy, and duration benchmarks |
| F-039 Review Trend Alerts | Rolling same-repo/branch baselines, strict greater-than-threshold warnings, 7-day dashboard sparkline, and explicit opt-in Slack/Teams trend notifications |
| F-060 CI Remediation | SARIF ingestion, bounded verified jobs, approval-gated apply, post-apply verification in a fresh candidate copy, separate status/observability evidence, read-only feedback learning with recovery metrics, explicit linked retries capped at two attempts, Markdown CI summaries, and a loopback-only CLI adapter through MCP and authenticated HTTP |
| F-061 Agentic Regression Triage | Read-only trend + CI planning with strict thresholds, root-cause hypotheses, bounded recommendations, and MCP/authenticated HTTP adapters |
| F-062 Test-first Agentic Remediation | Red/green regression tests in disposable candidates, secret scanning, stale-file checks, and approval-gated source/test apply through MCP and authenticated HTTP |
| F-063 Agentic Review Feedback Optimizer | Read-only lifecycle/benchmark/CI analysis with prioritized profile/prompt/model recommendations, minimum-sample thresholds, and approval/validation gates through MCP and authenticated HTTP |
| F-064 Agentic Review Change Simulator | Read-only baseline/candidate what-if analysis with signed metric deltas, ranked promote/keep/manual-review decisions, bounded output, and approval/validation gates through MCP and authenticated HTTP |
| F-065 Agentic Review Rollout Planner | Read-only dry-run canary planning with bounded sample size, schedule, canary percentage, rollback thresholds, and explicit approval gates through MCP and authenticated HTTP |
| F-066 Agentic Knowledge Steward | Read-only knowledge/rule recommendations from aggregate lifecycle, benchmark, CI, and pattern signals with deduplication, bounded output, and approval/validation gates through MCP and authenticated HTTP |
| F-067 Agentic Review Loop Orchestrator | Read-only feedback, simulation, rollout, and knowledge stages with dependency gates, combined validation, bounded output, and explicit approval boundaries through MCP and authenticated HTTP |
| F-068 Agentic Remediation Workflow Orchestrator | Read-only CI/test-first triage, remediation, verification, and optional rollout-evaluation stages with bounded job history, stable IDs, aggregate status, dependency/cancellation/manual-review gates, and explicit approval boundaries through MCP and authenticated HTTP |
| F-069 Agentic Review Rollout Evaluator | Read-only canary outcome evaluation with stable run/job/finding/candidate IDs, aggregate metrics, planned sample minimums, promotion/continue/rollback-review/manual-review/insufficient-evidence decisions, rollback thresholds, and explicit approval boundaries through MCP and authenticated HTTP |
| F-070 Agentic Remediation Outcome Learner | Read-only bounded CI/test-first outcome learning with stable finding/job IDs, failure-stage patterns, retry attempts, recovery and verification metrics, red/green test-first evidence, minimum pattern evidence, and approval-gated retry/test-first/manual-review/monitor recommendations through MCP and authenticated HTTP |
| F-071 Agentic Review Outcome Knowledge Loop | Read-only aggregate outcome-to-knowledge planning with F-070/F-066 input shapes, stable pattern/finding/job references, file glob/category targets, existing-knowledge deduplication, raw recovery-rate and test-first/post-apply manual-review gates, and benchmark/manual-review validation through MCP and authenticated HTTP |
| F-072 Agentic Review Safety Governor | Read-only retry/test-first/apply/rollout decisions with bounded job-history adapter, stable action/job/finding/run IDs, aggregate attempts/applied/run/canary usage, verified-applied dependencies, cancellation/approval/manual-review gates, F-069 promotion evidence, and run/sample budgets through MCP and authenticated HTTP |
| F-073 Agentic Review Evidence Graph | Read-only bounded lineage across review findings, remediation jobs, verification, rollout runs, and knowledge recommendations with namespaced stable node IDs, deterministic edges, aggregate metrics, missing-link manual review, and explicit approval boundaries through MCP and authenticated HTTP |
| F-074 Agentic Review Decision Audit | Read-only audit of sanitized F-072/F-073 plans with shared bounded references, aggregate action decisions, reason categories, approval/dependency/evidence bottlenecks, manual-review groups, per-kind evidence summaries, and 20-bottleneck/20-group output caps through MCP and authenticated HTTP |
| F-075 Agentic Remediation Playbook | Read-only bounded playbooks derived from F-070/F-071 aggregate patterns with stable step/pattern/finding/job IDs, dependency chains, validation and approval gates, five-step cap, and latest-verified-applied rollout evidence through MCP and authenticated HTTP |
| F-076 Agentic Remediation Risk Score | Read-only 0–100 ranked risk scores for F-070 findings and F-075 playbook steps using aggregate failure-stage, attempt, recovery, verification, dependency, validation, and approval evidence with stable IDs, reason categories, 30-pattern/20-item bounds, and omitted counts through MCP and authenticated HTTP |
| F-077 Agentic Remediation Portfolio Planner | Read-only dependency-aware portfolio selection from F-076 risk-scored F-075 steps with at most five selections, stable IDs, risk bands, attempt/run/job budget totals, separate manual-review/blocked lists, validation and approval gates through MCP and authenticated HTTP |
| F-035 File Templates | Glob-based prompt guidance from `.ollama-review.yaml` |
| F-036 TODO Finder | TODO/FIXME/HACK/XXX detection in added lines |
