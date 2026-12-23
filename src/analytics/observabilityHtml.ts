import type { AgentObservabilitySnapshot } from '../core/observability';

export function renderObservabilityDashboardHtml(snapshot: AgentObservabilitySnapshot): string {
	const jobs = snapshot.jobs;
	const evaluation = snapshot.evaluation;
	return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Agent Observability</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: var(--vscode-font-family, sans-serif); background: var(--vscode-editor-background, #1e1e1e); color: var(--vscode-editor-foreground, #ddd); padding: 24px; }
    h1 { font-size: 1.4em; margin-bottom: 6px; }
    h2 { font-size: 1em; margin: 22px 0 10px; }
    .subtitle { opacity: 0.65; margin-bottom: 20px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; }
    .card { background: var(--vscode-editor-inactiveSelectionBackground, #2a2a2a); border-radius: 8px; padding: 14px; text-align: center; }
    .value { font-size: 1.6em; font-weight: bold; }
    .label { font-size: 0.72em; opacity: 0.65; margin-top: 5px; text-transform: uppercase; }
    .panel { background: var(--vscode-editor-inactiveSelectionBackground, #2a2a2a); border-radius: 8px; padding: 16px; margin-top: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82em; }
    th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid var(--vscode-panel-border, #444); }
    th { opacity: 0.7; }
    .empty { opacity: 0.6; padding: 12px 0; }
  </style>
</head>
<body>
  <h1>Agent Observability</h1>
  <p class="subtitle">Verified agent jobs and evaluation quality in one view.</p>
  <div class="cards">
    ${card('Total jobs', String(jobs.totalJobs))}
    ${card('Active', String(jobs.activeJobs))}
    ${card('Approval required', String(jobs.approvalRequiredJobs))}
    ${card('Applied', String(jobs.appliedJobs))}
    ${card('Verification pass rate', percent(jobs.verificationPassRate))}
    ${card('Approval rate', percent(jobs.approvalRate))}
    ${card('Apply failure rate', percent(jobs.applyFailureRate))}
    ${card('Failed', String(jobs.failedJobs))}
    ${card('Post-apply failed', String(jobs.postApplyVerificationFailedJobs))}
    ${card('Cancelled', String(jobs.cancelledJobs))}
  </div>
  <div class="panel">
    <h2>Evaluation quality</h2>
    <div class="cards">
      ${card('Runs', String(evaluation.totalRuns))}
      ${card('Recall', percent(evaluation.recall))}
      ${card('False positives', percent(evaluation.falsePositiveRate))}
      ${card('Anchor accuracy', percent(evaluation.anchorAccuracy))}
      ${card('Average score', percent(evaluation.averageScore))}
    </div>
  </div>
  <div class="panel">
    <h2>Recent jobs</h2>
    ${renderRecentJobs(jobs.recentJobs)}
  </div>
  <div class="panel">
    <h2>Job status</h2>
    ${renderStatusDistribution(jobs.statusDistribution)}
  </div>
  <div class="panel">
    <h2>Models</h2>
    ${renderModels(evaluation.models)}
  </div>
</body>
</html>`;
}

function card(label: string, value: string): string {
	return `<div class="card"><div class="value">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>`;
}

function renderRecentJobs(jobs: AgentObservabilitySnapshot['jobs']['recentJobs']): string {
	if (jobs.length === 0) {
		return '<p class="empty">No agent jobs yet.</p>';
	}
	const rows = jobs.map(job => `<tr><td>${escapeHtml(job.id)}</td><td>${escapeHtml(job.status)}</td><td>${job.durationMs === undefined ? '—' : `${job.durationMs}ms`}</td></tr>`).join('');
	return `<table><thead><tr><th>Job</th><th>Status</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderStatusDistribution(distribution: Record<string, number>): string {
	const entries = Object.entries(distribution).sort((a, b) => b[1] - a[1]);
	if (entries.length === 0) {
		return '<p class="empty">No job status data.</p>';
	}
	const rows = entries.map(([status, count]) => `<tr><td>${escapeHtml(status)}</td><td>${count}</td></tr>`).join('');
	return `<table><thead><tr><th>Status</th><th>Jobs</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderModels(models: AgentObservabilitySnapshot['evaluation']['models']): string {
	if (models.length === 0) {
		return '<p class="empty">No evaluation runs yet.</p>';
	}
	const rows = models.map(model => `<tr><td>${escapeHtml(model.provider)}</td><td>${escapeHtml(model.model)}</td><td>${model.runs}</td><td>${percent(model.recall)}</td><td>${percent(model.falsePositiveRate)}</td><td>${percent(model.anchorAccuracy)}</td></tr>`).join('');
	return `<table><thead><tr><th>Provider</th><th>Model</th><th>Runs</th><th>Recall</th><th>False positives</th><th>Anchor accuracy</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function percent(value: number): string {
	return `${(value * 100).toFixed(1)}%`;
}

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
