import * as vscode from 'vscode';
import axios from 'axios';
import { getOllamaModel } from './utils';
import { getSkillsService } from './commands';
import { PerformanceMetrics } from './extension';
import { ChatSidebarProvider } from './chat/sidebarProvider';
import { toModelLimitChatMessage } from './chat/modelErrorUtils';
import { getCredential } from './credentials';
import {
  normalizeReviewResult,
  renderValidatedReviewMarkdown,
  type ValidatedStructuredReviewResult,
} from './reviewFindings';
import { createVsCodeAgentHandoff, type AgentHandoff } from './agentHandoff';

const CLAUDE_API_ENDPOINT = 'https://api.anthropic.com/v1/messages';
const MINIMAX_API_ENDPOINT = 'https://api.minimax.io/v1/text/chatcompletion_v2';

/**
 * Check if the model is a Claude model
 */
function isClaudeModel(model: string): boolean {
  return model.startsWith('claude-');
}

/**
 * Check if the model is a MiniMax model
 */
function isMiniMaxModel(model: string): boolean {
  return model.toLocaleLowerCase().startsWith('minimax-');
}

/**
 * Check if the model is an OpenAI-compatible model
 */
function isOpenAICompatibleModel(model: string): boolean {
  return model === 'openai-compatible';
}

export class OllamaReviewPanel {
  public static currentPanel: OllamaReviewPanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private _disposables: vscode.Disposable[] = [];
  private _context: vscode.ExtensionContext;
  private _conversationHistory: Array<{ role: 'user' | 'assistant' | 'system', content: string }> = [];
  private _originalDiff: string;
  private _reviewContent: string;
  private _reviewPrompt: string | null = null;
  private _metrics: PerformanceMetrics | null = null;
  private _structuredReview: ValidatedStructuredReviewResult | null = null;

  private constructor(panel: vscode.WebviewPanel, content: string, diff: string, context: vscode.ExtensionContext, metrics: PerformanceMetrics | null = null, structuredReview: ValidatedStructuredReviewResult | null = null, reviewPrompt: string | null = null) {
    this._panel = panel;
    this._context = context;
    this._originalDiff = diff;
    this._reviewContent = content;
    this._reviewPrompt = reviewPrompt;
    this._metrics = metrics;
    this._structuredReview = structuredReview;

    this._conversationHistory.push({ role: 'assistant', content: content });
    ChatSidebarProvider.getInstance()?.setLastReview(content);

    // 1. Set the initial HTML structure
    this._panel.webview.html = this._getHtmlForWebview();

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      async message => {
        switch (message.command) {
          case 'sendMessage':
            await this._handleUserMessage(message.text);
            break;
          case 'exportReview':
            await this._handleExport(message.format);
            break;
          case 'postToPR':
            await vscode.commands.executeCommand('ollama-code-review.postReviewToPR');
            break;
          case 'generateDiagram':
            await vscode.commands.executeCommand('ollama-code-review.generateDiagram');
            break;
          case 'generateCommitMessage':
            await vscode.commands.executeCommand('ollama-code-review.generateCommitMessage');
            break;
          case 'discussReview':
            await this._handleDiscussReview();
            break;
          case 'ignoreFinding':
            if (message.finding && typeof message.finding.id === 'string') {
              const result = await vscode.commands.executeCommand<{ score?: number }>('ollama-code-review.ignoreFinding', message.finding);
              this._removeStructuredFinding(message.finding.id, result?.score);
            }
            break;
          case 'quickFix':
            if (message.finding) {
              await vscode.commands.executeCommand('ollama-code-review.fixFinding', message.finding);
            }
            break;
          case 'copyDiff':
            await vscode.env.clipboard.writeText(this._originalDiff);
            vscode.window.showInformationMessage('Original git diff copied to clipboard!');
            break;
          case 'copyReviewPrompt':
            await this._handleCopyReviewPrompt();
            break;
        }
      },
      null,
      this._disposables
    );
  }

  public static createOrShow(content: string, diff: string, context: vscode.ExtensionContext, metrics: PerformanceMetrics | null = null, structuredReview: ValidatedStructuredReviewResult | null = null, reviewPrompt: string | null = null) {
    const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

    if (OllamaReviewPanel.currentPanel) {
      OllamaReviewPanel.currentPanel._panel.reveal(column);
      // Reset history for the new diff review
      OllamaReviewPanel.currentPanel._conversationHistory = [{ role: 'assistant', content }];
      OllamaReviewPanel.currentPanel._originalDiff = diff;
      OllamaReviewPanel.currentPanel._reviewContent = content;
      OllamaReviewPanel.currentPanel._reviewPrompt = reviewPrompt;
      OllamaReviewPanel.currentPanel._metrics = metrics;
      OllamaReviewPanel.currentPanel._structuredReview = structuredReview;
      ChatSidebarProvider.getInstance()?.setLastReview(content);
      // Refresh webview with new content and metrics
      OllamaReviewPanel.currentPanel._panel.webview.html = OllamaReviewPanel.currentPanel._getHtmlForWebview();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'ollamaReview', 'Ollama Code Review', column || vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    OllamaReviewPanel.currentPanel = new OllamaReviewPanel(panel, content, diff, context, metrics, structuredReview, reviewPrompt);
  }

  /**
   * F-022: Open (or reveal) the review panel in streaming mode.
   * The panel starts with empty content; call pushChunk() to feed tokens
   * and finalizeStream() when done.
   */
  public static startStreaming(diff: string, context: vscode.ExtensionContext): OllamaReviewPanel {
    const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

    if (OllamaReviewPanel.currentPanel) {
      OllamaReviewPanel.currentPanel._panel.reveal(column);
      OllamaReviewPanel.currentPanel._conversationHistory = [];
      OllamaReviewPanel.currentPanel._originalDiff = diff;
      OllamaReviewPanel.currentPanel._reviewContent = '';
      OllamaReviewPanel.currentPanel._reviewPrompt = null;
      OllamaReviewPanel.currentPanel._metrics = null;
      OllamaReviewPanel.currentPanel._structuredReview = null;
      OllamaReviewPanel.currentPanel._panel.webview.html = OllamaReviewPanel.currentPanel._getHtmlForWebview();
      OllamaReviewPanel.currentPanel._panel.webview.postMessage({ command: 'streamStart' });
      return OllamaReviewPanel.currentPanel;
    }

    const vscodePanel = vscode.window.createWebviewPanel(
      'ollamaReview', 'Ollama Code Review', column || vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    OllamaReviewPanel.currentPanel = new OllamaReviewPanel(vscodePanel, '', diff, context, null);
    OllamaReviewPanel.currentPanel._panel.webview.postMessage({ command: 'streamStart' });
    return OllamaReviewPanel.currentPanel;
  }

  /**
   * F-022: Append a token chunk from the streaming API response.
   */
  public pushChunk(chunk: string): void {
    this._reviewContent += chunk;
    this._panel.webview.postMessage({ command: 'streamChunk', chunk });
  }

  /**
   * F-022: Finalize the stream — update the stored history, attach metrics,
   * and tell the webview to do a final render and show the system info panel.
   */
  public finalizeStream(metrics: PerformanceMetrics | null): void {
    this._conversationHistory = [{ role: 'assistant', content: this._reviewContent }];
    this._metrics = metrics;
    ChatSidebarProvider.getInstance()?.setLastReview(this._reviewContent);
    this._panel.webview.postMessage({ command: 'streamEnd', metrics });
  }

  /**
   * Get the raw review content for posting to GitHub PR.
   */
  public getReviewContent(): string {
    return this._reviewContent;
  }

  /**
   * Get the original diff that was reviewed.
   */
  public getOriginalDiff(): string {
    return this._originalDiff;
  }

  public getStructuredReview(): ValidatedStructuredReviewResult | null {
    return this._structuredReview;
  }

  public getReviewPrompt(): string | null {
    return this._reviewPrompt;
  }

  public getAgentHandoff(): AgentHandoff {
    const review = this._structuredReview ?? normalizeReviewResult(this._reviewContent, this._originalDiff);
    return createVsCodeAgentHandoff(review, this._originalDiff, this._context, {
      metadata: {
        provider: this._metrics?.provider,
        model: this._metrics?.model,
        profile: this._metrics?.activeProfile,
      },
    });
  }

  private _removeStructuredFinding(findingId: string, score?: number): void {
    if (!this._structuredReview?.findings) {
      return;
    }

    const nextFindings = this._structuredReview.findings.filter(f => f.id !== findingId);
    if (nextFindings.length === this._structuredReview.findings.length) {
      return;
    }

    this._structuredReview = {
      ...this._structuredReview,
      findings: nextFindings,
    };
    this._reviewContent = renderValidatedReviewMarkdown(this._structuredReview);
    this._conversationHistory = [{ role: 'assistant', content: this._reviewContent }];
    ChatSidebarProvider.getInstance()?.setLastReview(this._reviewContent);
    this._syncMessages();
    this._panel.webview.postMessage({
      command: 'updateStructuredReview',
      structuredReview: this._structuredReview,
      score,
    });
  }

  private _syncMessages() {
    this._panel.webview.postMessage({
      command: 'updateMessages',
      messages: this._conversationHistory
    });
  }

  private async _handleDiscussReview(): Promise<void> {
    const provider = ChatSidebarProvider.getInstance();
    if (!provider) {
      vscode.window.showErrorMessage('Chat sidebar is not available yet. Please reopen the extension.');
      return;
    }

    const context = `Review:\n${this._reviewContent}\n\nDiff:\n${this._originalDiff}`;
    await provider.handleDiscussReview(context);
  }

  private async _handleCopyReviewPrompt(): Promise<void> {
    if (!this._reviewPrompt || !this._reviewPrompt.trim()) {
      vscode.window.showWarningMessage('The original review prompt is not available for this review.');
      return;
    }

    await vscode.env.clipboard.writeText(this._reviewPrompt);
    vscode.window.showInformationMessage('Review prompt copied to clipboard!');
  }

  private async _handleUserMessage(userMessage: string) {
    this._conversationHistory.push({ role: 'user', content: userMessage });
    this._syncMessages();
    this._panel.webview.postMessage({ command: 'showLoading' });

    try {
      const response = await this._getFollowUpResponse();
      this._conversationHistory.push({ role: 'assistant', content: response });
      this._syncMessages();
      this._panel.webview.postMessage({ command: 'hideLoading' });
    } catch (error) {
      const rawError = error instanceof Error ? error.message : 'Failed to get response';
      const model = getOllamaModel(vscode.workspace.getConfiguration('ollama-code-review'));
      const limitMessage = toModelLimitChatMessage(rawError, model);
      if (limitMessage) {
        this._conversationHistory.push({ role: 'assistant', content: limitMessage });
        this._syncMessages();
        this._panel.webview.postMessage({ command: 'hideLoading' });
      }
      this._panel.webview.postMessage({
        command: 'showError',
        error: rawError
      });
    }
  }

  private async _getFollowUpResponse(): Promise<string> {
    const config = vscode.workspace.getConfiguration('ollama-code-review');
    const model = getOllamaModel(config);
    
    // Build skill guidelines from multiple selected skills
    let skillGuidelines = '';
    const skillsService = getSkillsService();
    if (skillsService) {
      const selectedSkills = skillsService.getEffectiveSkills();
      if (selectedSkills && selectedSkills.length > 0) {
        const skillContents = selectedSkills.map((skill, index) =>
          `### Skill ${index + 1}: ${skill.name}\n${skill.content}`
        ).join('\n\n');
        skillGuidelines = `\n\nReview Guidelines (${selectedSkills.length} skill(s) applied):\n${skillContents}`;
      }
    }

    const systemContent = `You are an expert code reviewer. You are discussing this code diff:\n\n${this._originalDiff}${skillGuidelines}`;

    // Use Claude API if a Claude model is selected
    if (isClaudeModel(model)) {
      const apiKey = await getCredential('claudeApiKey', config);
      if (!apiKey) {
        throw new Error('Claude API key is not configured. Please set it in Settings > Ollama Code Review > Claude Api Key');
      }

      // Claude uses a different message format - system goes in a separate field
      const claudeMessages = this._conversationHistory.map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content
      }));

      const response = await axios.post(
        CLAUDE_API_ENDPOINT,
        {
          model: model,
          max_tokens: 8192,
          system: systemContent,
          messages: claudeMessages,
          temperature: config.get('temperature', 0)
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01'
          }
        }
      );

      const content = response.data.content;
      if (Array.isArray(content) && content.length > 0) {
        return content.map((block: { type: string; text: string }) =>
          block.type === 'text' ? block.text : ''
        ).join('').trim();
      }
      return '';
    }

    // Use MiniMax API if a MiniMax model is selected
    if (isMiniMaxModel(model)) {
      const apiKey = await getCredential('minimaxApiKey', config);
      if (!apiKey) {
        throw new Error('MiniMax API key is not configured. Please set it in Settings > Ollama Code Review > Minimax Api Key');
      }

      const minimaxModel = model;

      const minimaxMessages = [
        {
          role: 'system' as const,
          content: systemContent
        },
        ...this._conversationHistory.map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.content
        }))
      ];

      const response = await axios.post(
        MINIMAX_API_ENDPOINT,
        {
          model: minimaxModel,
          messages: minimaxMessages,
          temperature: config.get('temperature', 0),
          max_tokens: 8192
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 120000
        }
      );

      const choices = response.data.choices;
      if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
        return choices[0].message.content?.trim() || '';
      }
      return '';
    }

    // Use OpenAI-compatible API if selected
    if (isOpenAICompatibleModel(model)) {
      const endpoint = config.get<string>('openaiCompatible.endpoint', 'http://localhost:1234/v1');
      const apiKey = await getCredential('openaiCompatible.apiKey', config);
      const oaiModel = config.get<string>('openaiCompatible.model', '');

      if (!oaiModel) {
        throw new Error('OpenAI-compatible model is not configured. Please set it in Settings > Ollama Code Review > OpenAI Compatible > Model');
      }

      const url = `${endpoint.replace(/\/$/, '')}/chat/completions`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const oaiMessages = [
        { role: 'system' as const, content: systemContent },
        ...this._conversationHistory.map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.content
        }))
      ];

      const response = await axios.post(
        url,
        {
          model: oaiModel,
          messages: oaiMessages,
          temperature: config.get('temperature', 0),
          max_tokens: 8192
        },
        { headers, timeout: 120000 }
      );

      const oaiChoices = response.data.choices;
      if (Array.isArray(oaiChoices) && oaiChoices.length > 0 && oaiChoices[0].message) {
        return oaiChoices[0].message.content?.trim() || '';
      }
      return '';
    }

    // Otherwise use Ollama API
    const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate').replace('/generate', '/chat');

    // System message provides the context of the code being reviewed
    const messages = [
      {
        role: 'system',
        content: systemContent
      },
      ...this._conversationHistory
    ];

    const response = await axios.post(endpoint, {
      model: model,
      messages: messages,
      stream: false,
      options: { temperature: config.get('temperature', 0) }
    });

    return response.data.message.content.trim();
  }

  private async _handleExport(format: string) {
    const content = this._reviewContent;
    switch (format) {
      case 'clipboard':
        await vscode.env.clipboard.writeText(content);
        vscode.window.showInformationMessage('Review copied to clipboard!');
        break;
      case 'markdown':
        await this._saveAsMarkdown(content);
        break;
      case 'prDescription':
        await vscode.env.clipboard.writeText(this._formatAsPrDescription(content));
        vscode.window.showInformationMessage('PR description copied to clipboard!');
        break;
      case 'handoff':
        await vscode.env.clipboard.writeText(JSON.stringify(this.getAgentHandoff(), null, 2));
        vscode.window.showInformationMessage('Agent handoff JSON copied to clipboard!');
        break;
      case 'gist':
        await this._createGist(content);
        break;
    }
  }

  private async _saveAsMarkdown(content: string) {
    const timestamp = new Date().toISOString().split('T')[0];
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`code-review-${timestamp}.md`),
      filters: { 'Markdown': ['md'] }
    });
    if (uri) {
      await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf-8'));
      vscode.window.showInformationMessage(`Review saved to ${uri.fsPath}`);
    }
  }

  private _formatAsPrDescription(content: string): string {
    const config = vscode.workspace.getConfiguration('ollama-code-review');
    const model = getOllamaModel(config);
    const timestamp = new Date().toLocaleDateString();
    return `## AI Code Review\n\n> Generated on ${timestamp} by [Ollama Code Review](https://github.com/glorynguyen/ollama-code-review) using \`${model}\`\n\n---\n\n${content}`;
  }

  private async _createGist(content: string) {
    const config = vscode.workspace.getConfiguration('ollama-code-review');
    const token = await getCredential('github.gistToken', config);
    if (!token) {
      const action = await vscode.window.showErrorMessage(
        'GitHub token required to create a Gist. Set it in Settings > Ollama Code Review > GitHub Gist Token.',
        'Open Settings'
      );
      if (action === 'Open Settings') {
        vscode.commands.executeCommand('workbench.action.openSettings', 'ollama-code-review.github.gistToken');
      }
      return;
    }
    try {
      const { Octokit } = await import('@octokit/rest');
      const octokit = new Octokit({ auth: token });
      const timestamp = new Date().toISOString().split('T')[0];
      const response = await octokit.gists.create({
        description: `Code Review - ${timestamp}`,
        public: false,
        files: {
          [`code-review-${timestamp}.md`]: { content }
        }
      });
      const gistUrl = response.data.html_url!;
      const action = await vscode.window.showInformationMessage(
        'Gist created successfully!',
        'Open in Browser', 'Copy URL'
      );
      if (action === 'Open in Browser') {
        vscode.env.openExternal(vscode.Uri.parse(gistUrl));
      } else if (action === 'Copy URL') {
        await vscode.env.clipboard.writeText(gistUrl);
      }
    } catch (error) {
      vscode.window.showErrorMessage('Failed to create Gist: ' + (error instanceof Error ? error.message : 'Unknown error'));
    }
  }

  private _getHtmlForWebview() {
    // Pass the current history as a JSON string for the very first render
    const initialData = JSON.stringify(this._conversationHistory);
    const metricsData = JSON.stringify(this._metrics);
    const structuredReviewData = JSON.stringify(this._structuredReview);

    return `
<!DOCTYPE html>
<html>
<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; 
        script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; 
        style-src 'unsafe-inline' https://cdnjs.cloudflare.com; 
        img-src https:; 
        connect-src https:;">
    <script src="https://cdnjs.cloudflare.com/ajax/libs/marked/11.1.1/marked.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.0.8/purify.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github-dark.min.css">
    <script src="https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"></script>
    <style>
        body { font-family: var(--vscode-font-family); display: flex; flex-direction: column; height: 100vh; margin: 0; }
        .toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 6px 14px; background: var(--vscode-editorGroupHeader-tabsBackground, #1e1e1e); border-bottom: 1px solid #333; flex-shrink: 0; }
        .export-btn { display: inline-flex; align-items: center; gap: 4px; background: var(--vscode-button-secondaryBackground, #3a3a3a); color: var(--vscode-button-secondaryForeground, #ccc); border: 1px solid #444; border-radius: 3px; padding: 3px 10px; font-size: 12px; cursor: pointer; white-space: nowrap; }
        .export-btn:hover { background: var(--vscode-button-secondaryHoverBackground, #4a4a4a); color: var(--vscode-foreground, #fff); }
        .container { flex: 1; overflow-y: auto; padding: 20px; }
        .message { margin-bottom: 20px; padding: 10px; border-radius: 5px; }
        .assistant { background: var(--vscode-editor-background); border-left: 4px solid cyan; }
        .user { background: var(--vscode-input-background); border-left: 4px solid orange; }
        .input-area { padding: 20px; border-top: 1px solid #333; display: flex; gap: 10px; }
        input { flex: 1; background: #222; color: white; border: 1px solid #444; padding: 8px; }
        #loading { display: none; color: gray; margin-left: 20px; }

        /* Findings Styles */
        .findings-container { margin-top: 24px; border-top: 2px solid #333; padding-top: 20px; }
        .findings-title { font-size: 16px; font-weight: 600; margin-bottom: 16px; color: var(--vscode-descriptionForeground); display: flex; align-items: center; gap: 8px; }
        .score-pill { margin-left: auto; font-size: 12px; font-weight: 700; border-radius: 999px; padding: 2px 8px; border: 1px solid transparent; }
        .score-pill.good { color: #4caf50; border-color: rgba(76, 175, 80, 0.35); background: rgba(76, 175, 80, 0.08); }
        .score-pill.ok { color: #ff9800; border-color: rgba(255, 152, 0, 0.35); background: rgba(255, 152, 0, 0.08); }
        .score-pill.bad { color: #f44336; border-color: rgba(244, 67, 54, 0.35); background: rgba(244, 67, 54, 0.08); }
        .findings-empty { color: var(--vscode-descriptionForeground); font-size: 13px; padding: 8px 0; }
        .finding-item { background: var(--vscode-editor-inactiveSelectionBackground); border-radius: 6px; padding: 12px; margin-bottom: 12px; border-left: 4px solid #555; }
        .finding-item.critical { border-left-color: #f44336; }
        .finding-item.high { border-left-color: #ff9800; }
        .finding-item.medium { border-left-color: #ffc107; }
        .finding-item.low { border-left-color: #4caf50; }
        .finding-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
        .finding-meta { font-size: 11px; opacity: 0.7; font-family: var(--vscode-editor-font-family); }
        .finding-msg { font-size: 13px; line-height: 1.4; margin-bottom: 10px; }
        .finding-actions { display: flex; gap: 8px; }
        .action-btn { font-size: 11px; padding: 2px 8px; border-radius: 3px; cursor: pointer; border: 1px solid #444; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
        .action-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
        .action-btn.ignore-btn { color: #f44336; border-color: rgba(244, 67, 54, 0.4); }
        .action-btn.ignore-btn:hover { background: rgba(244, 67, 54, 0.1); }
        .action-btn.fix-btn { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; }
        .action-btn.fix-btn:hover { background: var(--vscode-button-hoverBackground); }

        /* Mermaid Diagram Styles */
        .mermaid { background: #1e1e1e; border-radius: 6px; padding: 16px; margin: 12px 0; overflow-x: auto; }
        .mermaid svg { max-width: 100%; }
        .diagram-actions { display: flex; gap: 6px; margin: 8px 0; }
        .diagram-actions button { background: var(--vscode-button-secondaryBackground, #3a3a3a); color: var(--vscode-button-secondaryForeground, #ccc); border: 1px solid #444; border-radius: 3px; padding: 3px 10px; font-size: 11px; cursor: pointer; }
        .diagram-actions button:hover { background: var(--vscode-button-secondaryHoverBackground, #4a4a4a); }

        /* Performance Metrics Styles */
        .metrics-panel {
            background: var(--vscode-editor-background);
            border-top: 1px solid #333;
            padding: 12px 20px;
            font-size: 12px;
            color: var(--vscode-descriptionForeground, #888);
        }
        .metrics-header {
            display: flex;
            align-items: center;
            cursor: pointer;
            user-select: none;
        }
        .metrics-header:hover { color: var(--vscode-foreground, #ccc); }
        .metrics-toggle {
            margin-right: 8px;
            transition: transform 0.2s;
        }
        .metrics-toggle.collapsed { transform: rotate(-90deg); }
        .metrics-title { font-weight: 600; }
        .metrics-content {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 8px 16px;
            margin-top: 10px;
            padding-top: 10px;
            border-top: 1px solid #333;
        }
        .metrics-content.hidden { display: none; }
        .metric-item {
            display: flex;
            flex-direction: column;
        }
        .metric-label {
            color: var(--vscode-descriptionForeground, #666);
            font-size: 10px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }
        .metric-value {
            color: var(--vscode-foreground, #ccc);
            font-family: var(--vscode-editor-font-family, monospace);
            font-size: 13px;
        }
        .metric-value.highlight { color: #4ec9b0; }
        .metric-value.warning { color: #dcdcaa; }
        .active-model-badge {
            display: inline-flex;
            align-items: center;
            background: rgba(78, 201, 176, 0.15);
            color: #4ec9b0;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            margin-left: auto;
        }
        .active-model-badge::before {
            content: '';
            width: 6px;
            height: 6px;
            background: #4ec9b0;
            border-radius: 50%;
            margin-right: 6px;
            animation: pulse 2s infinite;
        }
        .cache-badge {
            display: inline-flex;
            align-items: center;
            background: rgba(86, 156, 214, 0.16);
            color: #569cd6;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            margin-left: 8px;
        }
        @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.5; }
        }
    </style>
</head>
<body>
    <div class="toolbar">
        <button class="export-btn" onclick="exportReview('clipboard')" title="Copy review to clipboard">📋 Copy</button>
        <button class="export-btn" onclick="copyDiff()" title="Copy original git diff to clipboard">📄 Copy Diff</button>
        <button class="export-btn" onclick="copyReviewPrompt()" title="Copy the exact review prompt, including diff and active skills">🧠 Copy Prompt</button>
        <button class="export-btn" onclick="exportReview('handoff')" title="Copy structured handoff JSON for a coding agent">🤖 Agent Handoff</button>
        <button class="export-btn" onclick="exportReview('markdown')" title="Save as Markdown file">💾 Markdown</button>
        <button class="export-btn" onclick="exportReview('prDescription')" title="Copy as PR description">📄 PR Desc</button>
        <button class="export-btn" onclick="exportReview('gist')" title="Create GitHub Gist">🔗 Gist</button>
        <button class="export-btn" onclick="generateDiagram()" title="Generate Mermaid architecture diagram from code">📊 Diagram</button>
        <button class="export-btn" onclick="generateCommitMessage()" title="Generate commit message from staged changes">✨ Commit Msg</button>
        <button class="export-btn" onclick="postToPR()" title="Post review to GitHub PR" style="background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff); border-color: var(--vscode-button-background, #0e639c);">⬆ Post to PR</button>
        <button class="export-btn" onclick="discussReview()" title="Discuss this review in persistent chat">💬 Discuss</button>
    </div>
    <div class="container" id="chat"></div>
    <div id="loading">Thinking...</div>
    <div class="input-area">
        <input type="text" id="in" placeholder="Ask a question..." />
        <button id="send">Send</button>
    </div>
    <div class="metrics-panel" id="metrics-panel"></div>

    <script>
        const vscode = acquireVsCodeApi();
        let chatHistory = ${initialData};
        let metrics = ${metricsData};
        let structuredReview = ${structuredReviewData};
        let metricsExpanded = true;
        let reviewScoreOverride = null;

        function formatBytes(bytes) {
            if (!bytes) return 'N/A';
            const gb = bytes / (1024 * 1024 * 1024);
            if (gb >= 1) return gb.toFixed(2) + ' GB';
            const mb = bytes / (1024 * 1024);
            return mb.toFixed(1) + ' MB';
        }

        function formatDuration(seconds) {
            if (!seconds) return 'N/A';
            if (seconds < 1) return (seconds * 1000).toFixed(0) + ' ms';
            if (seconds < 60) return seconds.toFixed(2) + ' s';
            const mins = Math.floor(seconds / 60);
            const secs = (seconds % 60).toFixed(1);
            return mins + 'm ' + secs + 's';
        }

        function formatTokensPerSec(tps) {
            if (!tps) return 'N/A';
            return tps.toFixed(1) + ' tok/s';
        }

        function countFindings(findings) {
            const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
            (findings || []).forEach((finding) => {
                const severity = (finding.severity || 'info').toLowerCase();
                if (counts[severity] !== undefined) {
                    counts[severity]++;
                }
            });
            return counts;
        }

        function computeReviewScore(findings) {
            if (reviewScoreOverride !== null && reviewScoreOverride !== undefined) {
                return reviewScoreOverride;
            }

            const counts = countFindings(findings);
            const deduction =
                counts.critical * 20 +
                counts.high * 10 +
                counts.medium * 5 +
                counts.low * 2;
            return Math.max(0, Math.min(100, 100 - deduction));
        }

        function scoreClass(score) {
            if (score >= 80) return 'good';
            if (score >= 60) return 'ok';
            return 'bad';
        }

        function renderMetrics() {
            const panel = document.getElementById('metrics-panel');
            if (!metrics) {
                panel.style.display = 'none';
                return;
            }
            panel.style.display = 'block';

            let metricsHtml = [];

            // Provider/Model info
            if (metrics.provider || metrics.model) {
                const provider = metrics.provider ? metrics.provider.charAt(0).toUpperCase() + metrics.provider.slice(1) : '';
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Model</span><span class="metric-value">' + (metrics.model || 'Unknown') + '</span></div>');
                if (provider) {
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Provider</span><span class="metric-value">' + provider + '</span></div>');
                }
            }

            if (metrics.cached) {
                const cacheDate = metrics.cacheCreatedAt ? new Date(metrics.cacheCreatedAt) : null;
                const cacheLabel = cacheDate && !Number.isNaN(cacheDate.getTime()) ? cacheDate.toLocaleString() : 'Yes';
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Cache</span><span class="metric-value highlight">Hit</span></div>');
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Cached At</span><span class="metric-value">' + cacheLabel + '</span></div>');
                if (metrics.cacheHitCount !== undefined) {
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Cache Uses</span><span class="metric-value">' + metrics.cacheHitCount.toLocaleString() + '</span></div>');
                }
            }

            // Active review profile
            if (metrics.activeProfile && metrics.activeProfile !== 'general') {
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Profile</span><span class="metric-value highlight">' + metrics.activeProfile + '</span></div>');
            }

            // Ollama-specific metrics
            if (metrics.provider === 'ollama') {
                if (metrics.totalDurationSeconds) {
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Total Duration</span><span class="metric-value">' + formatDuration(metrics.totalDurationSeconds) + '</span></div>');
                }
                if (metrics.tokensPerSecond) {
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Generation Speed</span><span class="metric-value highlight">' + formatTokensPerSec(metrics.tokensPerSecond) + '</span></div>');
                }
                if (metrics.loadDuration) {
                    const loadSec = metrics.loadDuration / 1e9;
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Model Load</span><span class="metric-value">' + formatDuration(loadSec) + '</span></div>');
                }
            }

            // Token counts (common across providers)
            if (metrics.promptEvalCount) {
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Input Tokens</span><span class="metric-value">' + metrics.promptEvalCount.toLocaleString() + '</span></div>');
            }
            if (metrics.evalCount) {
                metricsHtml.push('<div class="metric-item"><span class="metric-label">Output Tokens</span><span class="metric-value">' + metrics.evalCount.toLocaleString() + '</span></div>');
            }

            // Hugging Face rate limit info
            if (metrics.provider === 'huggingface') {
                if (metrics.hfRateLimitRemaining !== undefined) {
                    const warningClass = metrics.hfRateLimitRemaining < 10 ? 'warning' : '';
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">HF Quota Remaining</span><span class="metric-value ' + warningClass + '">' + metrics.hfRateLimitRemaining + '</span></div>');
                }
                if (metrics.hfRateLimitReset) {
                    const resetDate = new Date(metrics.hfRateLimitReset * 1000);
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">Quota Resets</span><span class="metric-value">' + resetDate.toLocaleTimeString() + '</span></div>');
                }
            }

            // Active model info (Ollama)
            let activeModelBadge = '';
            if (metrics.activeModel) {
                activeModelBadge = '<span class="active-model-badge">In VRAM: ' + metrics.activeModel.name + '</span>';
                if (metrics.activeModel.sizeVram) {
                    metricsHtml.push('<div class="metric-item"><span class="metric-label">VRAM Usage</span><span class="metric-value highlight">' + formatBytes(metrics.activeModel.sizeVram) + '</span></div>');
                }
            }
            const cacheBadge = metrics.cached ? '<span class="cache-badge">Cached</span>' : '';

            const toggleClass = metricsExpanded ? '' : 'collapsed';
            const contentClass = metricsExpanded ? '' : 'hidden';

            panel.innerHTML = \`
                <div class="metrics-header" onclick="toggleMetrics()">
                    <span class="metrics-toggle \${toggleClass}">▼</span>
                    <span class="metrics-title">System Info</span>
                    \${cacheBadge}
                    \${activeModelBadge}
                </div>
                <div class="metrics-content \${contentClass}" id="metrics-content">
                    \${metricsHtml.join('')}
                </div>
            \`;
        }

        window.toggleMetrics = function() {
            metricsExpanded = !metricsExpanded;
            renderMetrics();
        };

        window.copyDiff = function() {
            vscode.postMessage({ command: 'copyDiff' });
        };

        window.copyReviewPrompt = function() {
            vscode.postMessage({ command: 'copyReviewPrompt' });
        };

        // Configure DOMPurify
        const purifyConfig = {
            ALLOWED_TAGS: [
                'p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li', 
                'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote',
                'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img'
            ],
            ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class']
        };

        function render() {
            // 1. Update Chat History
            const chatContainer = document.getElementById('chat');
            // Only update if chat container exists, otherwise it's initial load
            if (chatContainer) {
              chatContainer.innerHTML = '';
              chatHistory.forEach((m, index) => {
                const messageEl = renderMessage(m, index);
                chatContainer.appendChild(messageEl);
              });
            }
            
            // 2. Update Findings Section
            renderFindings();

            // Highlight only new elements
            document.querySelectorAll('#chat pre code:not([data-highlighted])').forEach(el => {
                hljs.highlightElement(el);
                el.setAttribute('data-highlighted', 'true');
            });
            
            if (chatContainer) {
                chatContainer.scrollTop = chatContainer.scrollHeight;
            }
        }

        function renderMessage(message, index) {
            const div = document.createElement('div');
            div.className = 'message ' + message.role;
            div.id = 'msg-' + index;
            
            const roleName = message.role === 'user' ? 'You' : 'Ollama';
            const html = DOMPurify.sanitize(marked.parse(message.content || ''), purifyConfig);
            
            div.innerHTML = \`<strong>\${roleName}</strong><div>\${html}</div>\`;
            return div;
        }

        function updateStreamingMessage() {
            const index = chatHistory.length > 0 ? chatHistory.length - 1 : 0;
            const message = chatHistory[index];
            const messageEl = document.getElementById('msg-' + index);
            
            if (messageEl) {
                const updatedEl = renderMessage(message, index);
                messageEl.innerHTML = updatedEl.innerHTML;
            } else {
                render();
            }
            
            const chatContainer = document.getElementById('chat');
            if (chatContainer) {
                chatContainer.scrollTop = chatContainer.scrollHeight;
            }
        }

        function renderFindings() {
            let wrapper = document.getElementById('findings-wrapper');
            if (!wrapper) {
                wrapper = document.createElement('div');
                wrapper.id = 'findings-wrapper';
                document.getElementById('chat').appendChild(wrapper);
            }

            if (!structuredReview?.findings) {
                wrapper.innerHTML = '';
                return;
            }

            const score = computeReviewScore(structuredReview.findings);
            const scorePill = \`<span class="score-pill \${scoreClass(score)}">Score \${score}/100</span>\`;

            if (structuredReview.findings.length === 0) {
                wrapper.innerHTML = \`
                    <div class="findings-container" id="findings-list">
                      <div class="findings-title">
                        <span>Review Findings (0)</span>
                        \${scorePill}
                      </div>
                      <div class="findings-empty">No active findings.</div>
                    </div>
                \`;
                return;
            }

            const findingsHtml = \`
                <div class="findings-container" id="findings-list">
                  <div class="findings-title">
                    <span>📋 Review Findings (\${structuredReview.findings.length})</span>
                    \${scorePill}
                  </div>
                  \${structuredReview.findings.map((f) => {
                    const file = f.anchor?.file || '';
                    const line = f.anchor?.line;
                    const safeId = encodeURIComponent(f.id);
                    return \`
                      <div class="finding-item \${(f.severity || 'medium').toLowerCase()}">
                        <div class="finding-header">
                          <span class="finding-meta">\${file || 'General'}\${line ? ' : L' + line : ''}</span>
                          <span class="finding-meta" style="font-weight: bold;">\${(f.severity || 'medium').toUpperCase()}</span>
                        </div>
                        <div class="finding-msg">\${DOMPurify.sanitize(marked.parse(f.summary), purifyConfig)}</div>
                        <div class="finding-actions">
                          \${file ? \`<button class="action-btn fix-btn" data-action="quickFix" data-id="\${safeId}">Quick Fix</button>\` : ''}
                          <button class="action-btn ignore-btn" data-action="ignoreFinding" data-id="\${safeId}">Ignore</button>
                        </div>
                      </div>
                    \`;
                  }).join('')}
                </div>
            \`;
            wrapper.innerHTML = findingsHtml;
            
            // Highlight findings code
            document.querySelectorAll('#findings-wrapper pre code:not([data-highlighted])').forEach(el => {
                hljs.highlightElement(el);
                el.setAttribute('data-highlighted', 'true');
            });
        }

        // Global event delegation for findings and other interactive elements
        document.getElementById('chat').addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-action]');
          if (!btn) return;
          
          const action = btn.getAttribute('data-action');
          const id = decodeURIComponent(btn.getAttribute('data-id'));
          
          if (action === 'ignoreFinding') {
            ignoreFinding(id);
          } else if (action === 'quickFix') {
            quickFix(id);
          }
        });

        window.ignoreFinding = function(id) {
          if (!structuredReview?.findings) return;
          const finding = structuredReview.findings.find(f => f.id === id);
          if (finding) {
            vscode.postMessage({ command: 'ignoreFinding', finding });
            // Remove from local list
            structuredReview.findings = structuredReview.findings.filter(f => f.id !== id);
            render();
          }
        };

        window.quickFix = function(id) {
          if (!structuredReview?.findings) return;
          const finding = structuredReview.findings.find(f => f.id === id);
          if (finding) {
            vscode.postMessage({ command: 'quickFix', finding });
          }
        };

        window.exportReview = function(format) {
            vscode.postMessage({ command: 'exportReview', format: format });
        };

        window.postToPR = function() {
            vscode.postMessage({ command: 'postToPR' });
        };

        window.generateDiagram = function() {
            vscode.postMessage({ command: 'generateDiagram' });
        };

        window.generateCommitMessage = function() {
            vscode.postMessage({ command: 'generateCommitMessage' });
        };

        window.discussReview = function() {
            vscode.postMessage({ command: 'discussReview' });
        };

        window.copyMermaidSource = function(id) {
            const el = document.getElementById(id);
            if (el) {
                const source = el.getAttribute('data-mermaid-source') || el.textContent;
                navigator.clipboard.writeText(source).then(() => {
                    const btn = el.parentElement.querySelector('.copy-diagram-btn');
                    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy Source'; }, 1500); }
                });
            }
        };

        document.getElementById('send').onclick = () => {
            const val = document.getElementById('in').value;
            if(val) {
                vscode.postMessage({ command: 'sendMessage', text: val });
                document.getElementById('in').value = '';
                document.getElementById('in').disabled = true;
            }
        };

        // Handle Enter key to send message
        document.getElementById('in').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                document.getElementById('send').click();
            }
        });

        // F-022: Streaming state
        let streamingContent = '';
        let streamRenderTimer = null;

        // 5. This listener is now correctly wired to the extension's _syncMessages()
        window.addEventListener('message', event => {
            const msg = event.data;
            switch (msg.command) {
                case 'updateMessages':
                    chatHistory = msg.messages;
                    render();
                    renderMermaidDiagrams();
                    break;
                case 'updateStructuredReview':
                    structuredReview = msg.structuredReview;
                    if (msg.score !== undefined) {
                        reviewScoreOverride = msg.score;
                    }
                    render();
                    renderMermaidDiagrams();
                    break;
                case 'updateFindings':
                    if (structuredReview) {
                        structuredReview.findings = msg.findings || [];
                        reviewScoreOverride = null;
                        render();
                    }
                    break;
                case 'showLoading':
                    document.getElementById('loading').style.display = 'block';
                    break;
                case 'hideLoading':
                    document.getElementById('loading').style.display = 'none';
                    document.getElementById('in').disabled = false;
                    document.getElementById('in').focus();
                    break;
                // F-022: Streaming messages
                case 'streamStart':
                    streamingContent = '';
                    chatHistory = [{ role: 'assistant', content: '' }];
                    render(); // Initial render for the first empty message
                    document.getElementById('loading').style.display = 'block';
                    document.getElementById('loading').textContent = 'Streaming review…';
                    break;
                case 'streamChunk':
                    streamingContent += msg.chunk;
                    if (chatHistory.length > 0) {
                        chatHistory[chatHistory.length - 1].content = streamingContent;
                    }
                    // Debounce renders to ~100ms to avoid thrashing
                    clearTimeout(streamRenderTimer);
                    streamRenderTimer = setTimeout(() => {
                        updateStreamingMessage();
                        streamRenderTimer = null;
                    }, 100);
                    break;
                case 'streamEnd':
                    clearTimeout(streamRenderTimer);
                    streamRenderTimer = null;
                    if (chatHistory.length > 0) {
                        chatHistory[chatHistory.length - 1].content = streamingContent;
                        updateStreamingMessage();
                    }
                    document.getElementById('loading').style.display = 'none';
                    document.getElementById('loading').textContent = 'Thinking...';
                    if (msg.metrics !== undefined && msg.metrics !== null) {
                        metrics = msg.metrics;
                    }
                    renderMermaidDiagrams();
                    renderMetrics();
                    // Re-enable chat input
                    document.getElementById('in').disabled = false;
                    break;
            }
        });

        // Initialize Mermaid.js
        if (typeof mermaid !== 'undefined') {
            mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });
        }

        async function renderMermaidDiagrams() {
            const mermaidDivs = document.querySelectorAll('.mermaid');
            for (let i = 0; i < mermaidDivs.length; i++) {
                const el = mermaidDivs[i];
                const source = el.textContent.trim();
                if (!source || el.getAttribute('data-rendered')) continue;
                try {
                    const id = 'mermaid-' + i + '-' + Date.now();
                    el.setAttribute('data-mermaid-source', source);
                    el.id = id;
                    const { svg } = await mermaid.render(id + '-svg', source);
                    el.innerHTML = svg + '<div class="diagram-actions"><button class="copy-diagram-btn" onclick="copyMermaidSource(\\\'' + id + '\\\')">Copy Source</button></div>';
                    el.setAttribute('data-rendered', 'true');
                } catch (err) {
                    el.innerHTML = '<pre style="color: #f48771;">Mermaid rendering error: ' + (err.message || err) + '</pre><pre>' + source + '</pre>';
                }
            }
        }

        render(); // Initial render
        renderMermaidDiagrams(); // Render any Mermaid diagrams
        renderMetrics(); // Render metrics panel
    </script>
</body>
</html>`;
  }

  public dispose() {
    OllamaReviewPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) { x.dispose(); }
    }
  }
}
