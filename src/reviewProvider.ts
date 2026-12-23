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
import { getReviewPanelHtml as getReviewPanelHtmlTemplate } from './reviewPanelHtml';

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

    return getReviewPanelHtmlTemplate({ value0: (initialData), value1: (metricsData), value2: (structuredReviewData) });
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
