# Settings Reference

All settings are prefixed with `ollama-code-review.*`. API keys, tokens, app passwords, and webhook URLs are stored in VS Code SecretStorage when configured through the extension; legacy settings remain only as a migration fallback.

This page groups common settings by workflow. For the complete list, current defaults, and long prompt/glob values, use **VS Code Settings → `@ext:VinhNguyen-Vincent.ollama-code-review`**.

## Review workflow

| Setting | Description | Default |
|---------|-------------|---------|
| `cache.enabled` | Reuse exact review results when prompt and model config match | `true` |
| `cache.ttlMinutes` | Minutes before cached review results expire | `1440` |
| `cache.maxEntries` | Maximum review results to keep in local cache | `50` |
| `frameworks` | Target frameworks used to tailor review guidance | `["React"]` |
| `diffFilter.ignorePaths` | Glob patterns for paths excluded from review diffs | `See Settings UI` |
| `preCommitGuard.severityThreshold` | Severity level that blocks commits | `high` |
| `preCommitGuard.timeout` | Timeout in seconds for the AI review during Review & Commit | `60` |
| `contextGathering.enabled` | Include related files as context | `true` |
| `contextGathering.maxFiles` | Maximum number of context files to include | `10` |
| `contextGathering.includeTests` | Include test files corresponding to changed source files | `true` |
| `contextGathering.includeTypeDefinitions` | Include `.d.ts` definitions for changed modules | `true` |
| `contextGathering.charBudget` | Total context character budget; `auto` scales with the model | `"auto"` |
| `restoreLastReview` | Auto-restore the last review's findings and annotations on startup | `true` |
| `streaming.enabled` | Enable token-by-token output | `true` |
| `findingLifecycle.enabled` | Track findings across reviews and apply learned suppressions | `true` |
| `verification.enabled` | Run build/lint/test checks in disposable candidate workspaces before apply and, when enabled by the host, again on the applied result | `false` |
| `verification.autoDetect` | Use existing package.json scripts when explicit commands are empty | `true` |
| `verification.commands` | Trusted shell commands used to verify a fix | `[]` |
| `verification.timeoutMs` | Timeout per verification command | `120000` |
| `agentMode.enabled` | Enable the five-step agentic multi-step review pipeline | `false` |
| `agentMode.maxContextFiles` | Maximum context files for the agentic pipeline | `10` |
| `agentMode.includeTests` | Include tests during agentic context gathering | `true` |
| `agentMode.includeTypes` | Include type definitions during agentic context gathering | `true` |
| `agentMode.selfCritique` | Run a self-critique pass during synthesis | `true` |
| `agentPersistence.enabled` | Persist terminal agent jobs and successful benchmark evaluation runs in global storage; active and approval-required jobs are not restored | `false` |
| `reviewPlanner.enabled` | Score the diff locally and apply a review plan | `false` |
| `reviewPlanner.autoApplyProfile` | Switch to the planner-recommended profile automatically | `true` |
| `dependencyReview.enabled` | Check newly added or upgraded direct dependencies against OSV | `true` |
| `dependencyReview.maxDependencies` | Maximum changed direct dependencies to query per review | `25` |
| `dependencyReview.timeoutMs` | OSV request timeout in milliseconds | `5000` |
| `dependencyReview.licensePolicy.allowed` | Allowed license identifiers or substrings | `[]` |
| `dependencyReview.licensePolicy.denied` | Denied license identifiers or substrings | `[]` |
| `reviewNoiseFilter.suppressBuildVerifiableFindings` | Suppress speculative findings already covered by build/lint checks | `true` |
| `reviewNoiseFilter.minConfidenceToKeep` | Minimum confidence for retaining build-verifiable findings | `0.9` |
| `todoFinder.enabled` | Surface TODO/FIXME/HACK/XXX markers in added lines | `true` |
| `todoFinder.markers` | Marker words detected in added lines | `["TODO", "FIXME", "HACK", "XXX"]` |
| `secretScanner.enabled` | Enable deterministic secret scanning | `true` |
| `secretScanner.excludePatterns` | Glob patterns excluded from secret scanning | `[]` |
| `annotations.enabled` | Show review findings as inline editor decorations | `true` |
| `annotations.showGutter` | Show severity icons in the editor gutter | `true` |
| `annotations.showLineHighlight` | Highlight lines with review findings | `true` |
| `annotations.showHover` | Show detailed finding information on hover | `true` |

## CI/CD and integrations

| Setting | Description | Default |
|---------|-------------|---------|
| `notifications.slack.webhookUrl` | Slack incoming webhook URL | `""` |
| `notifications.teams.webhookUrl` | Microsoft Teams incoming webhook URL | `""` |
| `notifications.discord.webhookUrl` | Discord incoming webhook URL | `""` |
| `notifications.triggerOn` | Severity levels that trigger notifications | `["critical", "high"]` |
| `github.token` | Legacy GitHub token fallback; new credentials should use SecretStorage | `""` |
| `github.commentStyle` | GitHub PR comment style: `summary` or `inline` | `"summary"` |
| `github.gistToken` | Legacy GitHub Gist token fallback | `""` |
| `gitlab.token` | GitLab Personal Access Token with `api` scope | `""` |
| `gitlab.baseUrl` | GitLab instance URL for self-hosted deployments | `"https://gitlab.com"` |
| `bitbucket.username` | Bitbucket username for App Password authentication | `""` |
| `bitbucket.appPassword` | Bitbucket App Password with pull-request read/write scopes | `""` |
| `ado.orgUrl` | Azure DevOps organization URL | `""` |
| `ado.project` | Azure DevOps project name | `""` |
| `ado.repoId` | Azure DevOps repository ID or name | `""` |
| `defaultBaseBranch` | Default base ref used for branch comparisons | `""` |

## MCP

| Setting | Description | Default |
|---------|-------------|---------|
| `mcp.enabled` | Enable the built-in MCP server and clipboard-only review mode | `false` |
| `mcp.port` | Port for the built-in MCP server | `19840` |
| `mcp.autoKillPortConflicts` | Automatically stop an existing local process using the configured port | `false` |
| `mcp.allowedOrigins` | Exact browser origins allowed for MCP clients; no wildcards | `[]` |
| `mcp.authToken` | Legacy fallback for the MCP token; new tokens use SecretStorage | `""` |
| `mcp.allowWriteTools` | Allow MCP file writes, commit-message updates, and agent job lifecycle mutations; requires a token | `false` |
| `mcp.allowExternalRepositories` | Allow Semble repositories outside the workspace | `false` |
| `mcp.semble.pythonPath` | Python executable for Semble-backed code search | `""` |
| `mcp.externalServers` | Configuration for connecting to external MCP servers | `{}` |

## Providers

| Setting | Description | Default |
|---------|-------------|---------|
| `model` | AI model used for reviews and other AI actions | `"gemma4:31b-cloud"` |
| `autoSelectModel` | Automatically switch to the best model based on task | `false` |
| `claudeApiKey` | Anthropic API key | `""` |
| `geminiApiKey` | Google AI Studio API key | `""` |
| `mistralApiKey` | Mistral AI API key | `""` |
| `minimaxApiKey` | MiniMax API key | `""` |
| `glmApiKey` | GLM/Z.AI API key | `""` |
| `hfApiKey` | Hugging Face API token | `""` |
| `v0ApiKey` | v0 API key | `""` |
| `hfModel` | Default Hugging Face model | `"Qwen/Qwen2.5-Coder-7B-Instruct"` |
| `openaiCompatible.endpoint` | Base URL for an OpenAI-compatible server | `"http://localhost:1234/v1"` |
| `openaiCompatible.apiKey` | Optional API key for an OpenAI-compatible server | `""` |
| `openaiCompatible.model` | Default model for an OpenAI-compatible server | `""` |
| `customModel` | Custom model identifier | `""` |
| `endpoint` | Local Ollama generate API endpoint | `"http://localhost:11434/api/generate"` |
| `temperature` | Creativity of the AI response (0.0 to 1.0) | `0` |

## Advanced

| Setting | Description | Default |
|---------|-------------|---------|
| `coverage.includeGlob` | Glob pattern for files included in Coverage view | `**/*.{ts,js,tsx,jsx,py,java,cs,go,rb,php,rs,swift,kt,vue,svelte,c,cpp,h}` |
| `coverage.excludeGlob` | Glob patterns for files excluded from Coverage view | `See Settings UI` |
| `coverage.staleAfterDays` | Mark files as stale after this many days since their last review | `14` |
| `coverage.maxFiles` | Maximum workspace files to scan for Coverage | `1000` |
| `codeHealth.enabled` | Enable per-file health tracking and regression detection | `true` |
| `codeHealth.regressionThreshold` | Score drop that triggers a regression warning | `10` |
| `codeHealth.blockOnRegression` | Block commits when a file health regression is detected | `false` |
| `codeHealth.hotspotCount` | Number of worst-scoring files shown in Code Health view | `15` |
| `trendAlerts.enabled` | Enable rolling review-quality analysis and local VS Code warnings | `true` |
| `trendAlerts.windowDays` | Rolling window in days for the previous-review baseline | `7` |
| `trendAlerts.dropPercent` | Alert only when the score drops by more than this percentage | `20` |
| `trendAlerts.minSamples` | Minimum previous reviews required before an alert | `2` |
| `trendAlerts.externalNotifications` | Also send trend alerts to configured Slack/Teams webhooks | `false` |
| `autoReview.enabled` | Enable background review on file save | `false` |
| `autoReview.debounceMs` | Milliseconds to wait after the last save before reviewing | `3000` |
| `autoReview.minSeverity` | Only notify for findings at or above this severity | `high` |
| `autoReview.excludePatterns` | Glob patterns skipped during auto-review | `See Settings UI` |
| `autoReview.showAnnotations` | Apply inline annotations after auto-review | `true` |
| `autoReview.notifyOnFindings` | Show a notification when findings exceed the configured severity | `true` |
| `autoReview.confirmBeforeReview` | Ask before running an auto-review after each save | `false` |
| `autoReview.useSmartContext` | Build smart context for auto-reviews | `true` |
| `batch.maxFileSizeKb` | Maximum file size in KB for batch reviews | `100` |
| `batch.includeGlob` | Glob pattern for file types included in folder reviews | `**/*.{ts,js,tsx,jsx,py,go,java,php,rb,cs,cpp,c,h}` |
| `batch.excludeGlob` | Glob patterns excluded from folder reviews | `See Settings UI` |
| `contentstack.enabled` | Enable Contentstack schema validation | `false` |
| `contentstack.schemaSource` | Contentstack schema source: `local` or `api` | `"local"` |
| `contentstack.apiKey` | Contentstack API key | `""` |
| `contentstack.managementToken` | Contentstack management token | `""` |
| `contentstack.apiHost` | Contentstack API host | `"https://api.contentstack.io"` |
| `contentstack.localSchemaPath` | Local Contentstack schema path | `".contentstack/schema.json"` |
| `contentstack.maxContentTypes` | Maximum Contentstack component schemas to inject | `5` |
| `sitecore.enabled` | Enable Sitecore schema validation | `false` |
| `sitecore.schemaSource` | Sitecore schema source: `auto`, `graphql`, or `local` | `"auto"` |
| `sitecore.envFile` | Environment file used to auto-detect Sitecore credentials | `".env.local"` |
| `sitecore.graphqlEndpoint` | Sitecore GraphQL endpoint | `""` |
| `sitecore.siteName` | Sitecore site name | `""` |
| `sitecore.apiKey` | Sitecore API key | `""` |
| `sitecore.localSchemaPath` | Local Sitecore schema cache path | `".sitecore/schema-cache.json"` |
| `sitecore.cacheTtlMinutes` | Minutes before the Sitecore schema cache is refreshed | `60` |
| `sitecore.validateFieldTypes` | Validate field types against the schema | `true` |
| `sitecore.validatePlaceholders` | Validate placeholders against the schema | `true` |
| `sitecore.maxComponents` | Maximum Sitecore component schemas injected into reviews | `10` |
| `copyFunction.maxDepth` | Maximum BFS depth for call-graph expansion | `3` |
| `copyFunction.maxFunctions` | Maximum functions collected during call-graph expansion | `15` |
| `copyFunction.maxCharsPerFunction` | Maximum characters per function body | `8000` |
| `copyFunction.characterBudget` | Total character budget for collected functions | `64000` |
| `copyWithImports.noLimits` | Remove Smart Context limits; use carefully with large files | `false` |
| `knowledgeBase.enabled` | Enable Team Knowledge Base | `true` |
| `knowledgeBase.maxEntries` | Maximum knowledge entries injected into review prompts | `10` |
| `rag.enabled` | Enable RAG context injection | `false` |
| `rag.indexOnStartup` | Re-index the workspace in the background at launch | `false` |
| `rag.embeddingModel` | Ollama model used for vectors | `"nomic-embed-text"` |
| `rag.maxResults` | Maximum related snippets included in reviews | `5` |
| `rag.similarityThreshold` | Minimum similarity score for retrieved snippets | `0.65` |
| `rag.includeGlob` | Glob pattern for files included in the RAG index | `See Settings UI` |
| `rag.excludeGlob` | Glob patterns excluded from the RAG index | `See Settings UI` |
| `rag.chunkSize` | Size of each indexed code chunk in characters | `1500` |
| `rag.chunkOverlap` | Overlap between indexed code chunks in characters | `150` |
| `skills.defaultRepository` | Default agent-skills repository | `"vercel-labs/agent-skills"` |
| `skills.additionalRepositories` | Additional agent-skills repositories | `[]` |
| `skills.autoApply` | Automatically apply selected skills to reviews | `true` |
| `customProfiles` | Custom review profiles | `[]` |
| `testFramework` | Preferred test framework detection mode | `"auto"` |
| `projectCode` | Default Jira/project key prefix for commit messages | `""` |
| `hfPopularModels` | Popular Hugging Face model presets | `See Settings UI` |
| `prompt.review` | Custom review prompt template | `See Settings UI` |
| `prompt.commitMessage` | Custom commit-message prompt template | `See Settings UI` |

## Complete list

For the full list of configuration options, open **VS Code Settings** and search for `@ext:VinhNguyen-Vincent.ollama-code-review`.
