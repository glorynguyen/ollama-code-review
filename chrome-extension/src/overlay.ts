import { ModelManager, type ReviewProgress } from './modelManager';
import type {
	ApplyCommitMessageMessage,
	FetchBranchReviewBundleMessage,
	FetchRepoDefaultsMessage,
	FetchCommitPromptMessage,
	FetchStagedReviewBundleMessage,
	PageContext,
	ScoreReviewMessage,
	SetMcpTokenMessage,
	TestMcpConnectionMessage,
} from './types';
import { getChromeSecret, setChromeSecret } from './secrets';

const modelManager = new ModelManager();

const repoMetaEl = getElement<HTMLParagraphElement>('repo-meta');
const repoPathEl = getElement<HTMLParagraphElement>('repo-path');
const configZoneEl = getElement<HTMLDivElement>('config-zone');
const statusEl = getElement<HTMLDivElement>('status');
const reviewRunnerEl = getElement<HTMLDivElement>('review-runner');
const reviewProgressLabelEl = getElement<HTMLSpanElement>('review-progress-label');
const reviewProgressBarEl = getElement<HTMLProgressElement>('review-progress-bar');
const cancelReviewButton = getElement<HTMLButtonElement>('cancel-review-btn');
const mcpTestResultEl = getElement<HTMLDivElement>('mcp-test-result');
const mcpTestResultTextEl = getElement<HTMLPreElement>('mcp-test-result-text');
const mcpStatusChipEl = getElement<HTMLButtonElement>('mcp-status-chip');
const mcpStatusTextEl = getElement<HTMLSpanElement>('mcp-status-text');
const outputPreviewEl = getElement<HTMLDivElement>('output-preview');
const outputEl = getElement<HTMLPreElement>('output');
const tokenInput = getElement<HTMLInputElement>('mcp-token-input');
const modelSelect = getElement<HTMLSelectElement>('model-select');
const branchPromptModeSelect = getElement<HTMLSelectElement>('branch-prompt-mode-select');
const baseRefInput = getElement<HTMLInputElement>('base-ref-input');
const baseRefHintEl = getElement<HTMLElement>('base-ref-hint');
const targetRefInput = getElement<HTMLInputElement>('target-ref-input');
const lightCheckCriteriaField = getElement<HTMLElement>('light-check-criteria-field');
const lightCheckCriteriaInput = getElement<HTMLTextAreaElement>('light-check-criteria-input');
const commitDraftInput = getElement<HTMLInputElement>('commit-draft-input');
const slackWebhookInput = getElement<HTMLInputElement>('slack-webhook-input');
const slackHelpButton = getElement<HTMLButtonElement>('slack-help-btn');
const slackInstructionsEl = getElement<HTMLDivElement>('slack-instructions');
const saveTokenButton = getElement<HTMLButtonElement>('save-token-btn');
const saveSlackButton = getElement<HTMLButtonElement>('save-slack-btn');
const testMcpButton = getElement<HTMLButtonElement>('test-mcp-btn');
const closeMcpResultButton = getElement<HTMLButtonElement>('close-mcp-result-btn');
const previewTabButton = getElement<HTMLButtonElement>('preview-tab-btn');
const markdownTabButton = getElement<HTMLButtonElement>('markdown-tab-btn');
const chatTabButton = getElement<HTMLButtonElement>('chat-tab-btn');
const chatContainerEl = getElement<HTMLDivElement>('chat-container');
const chatMessagesEl = getElement<HTMLDivElement>('chat-messages');
const chatInputEl = getElement<HTMLInputElement>('chat-input');
const chatSendButton = getElement<HTMLButtonElement>('chat-send-btn');
const clearChatButton = getElement<HTMLButtonElement>('clear-chat-btn');
const loadModelButton = getElement<HTMLButtonElement>('load-model-btn');
const reviewStagedButton = getElement<HTMLButtonElement>('review-staged-btn');
const reviewBranchesButton = getElement<HTMLButtonElement>('review-branches-btn');
const generateCommitButton = getElement<HTMLButtonElement>('generate-commit-btn');
const toggleConfigButton = getElement<HTMLButtonElement>('toggle-config-btn');
const popoutButton = getElement<HTMLButtonElement>('popout-btn');
const closeButton = getElement<HTMLButtonElement>('close-btn');

let pageContext: PageContext | null = null;
let outputMarkdown = '';
let configCollapsed = false;
let aiChatHistory: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
	{ role: 'system', content: 'You are a helpful AI assistant integrated into a code review browser extension.' },
];
const LIGHT_CHECK_CRITERIA_STORAGE_KEY = 'ocr.lightCheckCriteria';
const PAGE_CONTEXT_STORAGE_KEY = 'ocr.lastPageContext';
const DEFAULT_LIGHT_CHECK_CRITERIA = [
	'Syntax issues',
	'Naming convention problems',
];

function getParentOrigin(): string {
	const ancestorOrigin = (window.location as unknown as { ancestorOrigins?: string[] }).ancestorOrigins?.[0];
	if (ancestorOrigin) {
		return ancestorOrigin;
	}
	if (document.referrer) {
		try {
			return new URL(document.referrer).origin;
		} catch {
			return '';
		}
	}
	return '';
}

const pageOrigin = getParentOrigin();
const extensionOrigin = new URL(chrome.runtime.getURL('')).origin;

if (window.self === window.top) {
	popoutButton.hidden = true;
	void hydratePageContextFromStorage();
}

resetOutput();
void refreshMcpStatus(false);
initializeBranchReviewControls();

window.addEventListener('message', (event: MessageEvent) => {
	if (
		event.source !== window.parent
		|| !pageOrigin
		|| (event.origin !== pageOrigin && event.origin !== extensionOrigin)
	) {
		return;
	}
	if (event.data?.type !== 'OCR_PAGE_CONTEXT') {
		return;
	}

	pageContext = event.data.payload as PageContext;
	void persistPageContext(pageContext);
	updateUiFromPageContext(pageContext);
});

async function persistPageContext(context: PageContext): Promise<void> {
	await chrome.storage.session.set({ [PAGE_CONTEXT_STORAGE_KEY]: context });
	await chrome.storage.local.remove(PAGE_CONTEXT_STORAGE_KEY);
}

async function hydratePageContextFromStorage(): Promise<void> {
	const stored = await chrome.storage.session.get(PAGE_CONTEXT_STORAGE_KEY);
	let context = stored[PAGE_CONTEXT_STORAGE_KEY] as PageContext | undefined;
	if (!context) {
		const legacy = await chrome.storage.local.get(PAGE_CONTEXT_STORAGE_KEY);
		context = legacy[PAGE_CONTEXT_STORAGE_KEY] as PageContext | undefined;
		if (context) {
			await chrome.storage.session.set({ [PAGE_CONTEXT_STORAGE_KEY]: context });
		}
	}
	await chrome.storage.local.remove(PAGE_CONTEXT_STORAGE_KEY);
	if (context) {
		pageContext = context;
		updateUiFromPageContext(pageContext);
		statusEl.textContent = 'PR context loaded for this browser session.';
	}
}

function updateUiFromPageContext(context: PageContext): void {
	repoMetaEl.textContent = `${context.owner}/${context.repo} · ${context.baseRef} → ${context.headRef}`;
	repoPathEl.hidden = true;
	baseRefInput.value = context.baseRef;
	updateBaseRefHint(`Using pull request base branch: ${context.baseRef}`);
	targetRefInput.value = context.headRef;
	statusEl.textContent = 'PR context received from the current page.';
	void hydrateRepoDefaults().catch(renderError);
}

void hydrateToken();
void hydrateSlackConfig();

saveTokenButton.addEventListener('click', () => {
	void saveToken().catch(renderError);
});

saveSlackButton.addEventListener('click', () => {
	void saveSlackConfig().catch(renderError);
});

popoutButton.addEventListener('click', () => {
	void chrome.runtime.sendMessage({ type: 'OPEN_OVERLAY_WINDOW' }).catch(renderError);
});

slackHelpButton.addEventListener('click', () => {
	slackInstructionsEl.hidden = !slackInstructionsEl.hidden;
	slackHelpButton.textContent = slackInstructionsEl.hidden ? '?' : '×';
	slackHelpButton.title = slackInstructionsEl.hidden ? 'How to get a Slack Webhook URL?' : 'Close instructions';
});

testMcpButton.addEventListener('click', () => {
	void refreshMcpStatus(true).catch(renderError);
});

mcpStatusChipEl.addEventListener('click', () => {
	if (mcpTestResultEl.hidden) {
		void refreshMcpStatus(true).catch(renderError);
	} else {
		hideMcpDetails();
	}
});

closeMcpResultButton.addEventListener('click', () => {
	hideMcpDetails();
});

cancelReviewButton.addEventListener('click', () => {
	cancelReviewButton.disabled = true;
	statusEl.textContent = 'Cancelling review...';
	void modelManager.cancelGeneration().catch(renderError);
});

previewTabButton.addEventListener('click', () => {
	setActiveOutputTab('preview');
});

markdownTabButton.addEventListener('click', () => {
	setActiveOutputTab('markdown');
});

chatTabButton.addEventListener('click', () => {
	setActiveOutputTab('chat');
});

chatSendButton.addEventListener('click', () => {
	void handleChatSend().catch(renderError);
});

clearChatButton.addEventListener('click', () => {
	clearChatHistory();
});

chatInputEl.addEventListener('keypress', (e) => {
	if (e.key === 'Enter') {
		void handleChatSend().catch(renderError);
	}
});

loadModelButton.addEventListener('click', () => {
	void modelManager.ensureLoaded(modelSelect.value, updateProgress).then(() => {
		statusEl.textContent = `Model ready: ${modelSelect.value}`;
	}).catch(renderError);
});

reviewStagedButton.addEventListener('click', () => {
	void runStagedReview().catch(renderError);
});

branchPromptModeSelect.addEventListener('change', () => {
	updateLightCheckCriteriaVisibility();
});

lightCheckCriteriaInput.addEventListener('input', () => {
	persistLightCheckCriteria();
});

reviewBranchesButton.addEventListener('click', () => {
	void runBranchReview().catch(renderError);
});

generateCommitButton.addEventListener('click', () => {
	void runCommitMessageGeneration().catch(renderError);
});

toggleConfigButton.addEventListener('click', () => {
	setConfigCollapsed(!configCollapsed);
});

closeButton.addEventListener('click', () => {
	if (window.self !== window.top && pageOrigin) {
		window.parent.postMessage({ type: 'OCR_CLOSE_OVERLAY' }, pageOrigin);
	} else {
		window.close();
	}
});

async function hydrateToken(): Promise<void> {
	tokenInput.value = await getChromeSecret('mcpToken');
}

async function hydrateSlackConfig(): Promise<void> {
	slackWebhookInput.value = await getChromeSecret('slackWebhookUrl');
}

async function saveSlackConfig(): Promise<void> {
	const url = slackWebhookInput.value.trim();
	if (url && !url.startsWith('https://hooks.slack.com/')) {
		statusEl.textContent = 'Error: Slack Webhook URL must start with https://hooks.slack.com/';
		return;
	}

	await setChromeSecret('slackWebhookUrl', url);
	statusEl.textContent = 'Slack Webhook URL saved.';
}

async function hydrateRepoDefaults(): Promise<void> {
	const message: FetchRepoDefaultsMessage = {
		type: 'FETCH_REPO_DEFAULTS',
		payload: {
			host: pageContext?.host,
			owner: pageContext?.owner,
			repo: pageContext?.repo,
		},
	};
	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		return;
	}

	const repositoryPath = String(response.data?.repositoryPath ?? '').trim();
	if (repositoryPath) {
		repoPathEl.textContent = repositoryPath;
		repoPathEl.hidden = false;
	}

	const defaultBaseBranch = String(response.data?.defaultBaseBranch ?? '').trim();
	if (defaultBaseBranch) {
		baseRefInput.value = defaultBaseBranch;
		baseRefInput.placeholder = defaultBaseBranch;
		updateBaseRefHint(`Using VS Code repo default base branch: ${defaultBaseBranch}`);
		return;
	}

	if (pageContext?.baseRef) {
		updateBaseRefHint(`Using pull request base branch: ${pageContext.baseRef}`);
	}
}

function updateBaseRefHint(text: string): void {
	baseRefHintEl.textContent = text;
}

async function saveToken(): Promise<void> {
	const message: SetMcpTokenMessage = {
		type: 'SET_MCP_TOKEN',
		payload: { token: tokenInput.value },
	};
	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to save MCP token.');
	}
	statusEl.textContent = 'Saved MCP token for the current browser session.';
	await refreshMcpStatus(false);
}

async function refreshMcpStatus(showDetails: boolean): Promise<void> {
	statusEl.textContent = 'Checking MCP connection...';
	setMcpStatus('checking', 'Checking MCP…');
	const saveMessage: SetMcpTokenMessage = {
		type: 'SET_MCP_TOKEN',
		payload: { token: tokenInput.value },
	};
	const saveResponse = await chrome.runtime.sendMessage(saveMessage);
	if (!saveResponse?.ok) {
		throw new Error(saveResponse?.error ?? 'Failed to save MCP token before testing.');
	}

	const testMessage: TestMcpConnectionMessage = {
		type: 'TEST_MCP_CONNECTION',
		payload: {},
	};
	const response = await chrome.runtime.sendMessage(testMessage);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'MCP connection test failed.');
	}

	const configPreview = truncateText(String(response.data.configPreview ?? '{}'), 600);
	const details = [
		'MCP connection OK',
		`Server: ${response.data.health?.server ?? 'unknown'}`,
		`Health: ${response.data.health?.status ?? 'unknown'}`,
		`Workspace repos found: ${response.data.workspaceRepoCount ?? 0}`,
		'Config preview:',
		configPreview,
	].join('\n');
	setMcpStatus('connected', `MCP connected · ${response.data.workspaceRepoCount ?? 0} repo(s)`);
	if (showDetails) {
		showMcpDetails(details);
	}
	statusEl.textContent = 'MCP connection test succeeded.';
}

async function runStagedReview(): Promise<void> {
	resetOutput();
	statusEl.textContent = 'Loading model and retrieving staged changes...';

	await modelManager.ensureLoaded(modelSelect.value, updateProgress);

	const message: FetchStagedReviewBundleMessage = {
		type: 'FETCH_STAGED_REVIEW_BUNDLE',
		payload: {
			host: pageContext?.host,
			owner: pageContext?.owner,
			repo: pageContext?.repo,
		},
	};

	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to fetch staged diff from MCP.');
	}

	await runCancelableReview(
		'Generating staged-changes review...',
		{
			modelId: modelSelect.value,
			promptText: String(response.data.promptText ?? ''),
			prTitle: pageContext?.prTitle ?? 'Local staged changes',
			prDescription: pageContext?.prDescription ?? 'Reviewing local staged changes from the current workspace.',
			diff: response.data.diff as string,
		},
		'Staged-changes review complete.',
	);
}

async function runBranchReview(): Promise<void> {
	const baseRef = baseRefInput.value.trim();
	const targetRef = targetRefInput.value.trim();
	const promptMode = branchPromptModeSelect.value === 'default' ? 'default' : 'light-check';
	const lightCheckCriteria = getLightCheckCriteria();

	if (!baseRef || !targetRef) {
		throw new Error('Both base branch and target branch are required.');
	}

	resetOutput();
	statusEl.textContent = `Loading model and retrieving branch diff (${baseRef} → ${targetRef})...`;

	await modelManager.ensureLoaded(modelSelect.value, updateProgress);

	const message: FetchBranchReviewBundleMessage = {
		type: 'FETCH_BRANCH_REVIEW_BUNDLE',
		payload: {
			host: pageContext?.host,
			owner: pageContext?.owner,
			repo: pageContext?.repo,
			baseRef,
			targetRef,
			promptMode,
			lightCheckCriteria,
		},
	};

	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to fetch branch diff from MCP.');
	}

	await runCancelableReview(
		`Generating branch comparison review (${baseRef} → ${targetRef})...`,
		{
			modelId: modelSelect.value,
			promptText: String(response.data.promptText ?? ''),
			prTitle: pageContext?.prTitle ?? `Branch comparison: ${baseRef} → ${targetRef}`,
			prDescription: pageContext?.prDescription ?? `Reviewing changes between ${baseRef} and ${targetRef}.`,
			diff: response.data.diff as string,
			promptMode,
			lightCheckCriteria,
		},
		`Branch comparison review complete (${baseRef} → ${targetRef}).`,
	);
}

async function runCommitMessageGeneration(): Promise<void> {
	resetOutput();
	statusEl.textContent = 'Loading model and preparing commit message prompt...';

	await modelManager.ensureLoaded(modelSelect.value, updateProgress);

	const message: FetchCommitPromptMessage = {
		type: 'FETCH_COMMIT_PROMPT',
		payload: {
			host: pageContext?.host,
			owner: pageContext?.owner,
			repo: pageContext?.repo,
			existingMessage: commitDraftInput.value.trim(),
		},
	};

	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to fetch commit prompt from MCP.');
	}

	statusEl.textContent = 'Generating commit message from staged changes...';
	const commitMessage = await modelManager.generateCommitMessage(
		{
			modelId: modelSelect.value,
			commitPrompt: String(response.data.promptText ?? ''),
			diffText: String(response.data.diffText ?? ''),
			draftMessage: String(response.data.draftMessage ?? commitDraftInput.value.trim()),
		},
		(token) => {
			appendOutput(token);
		},
	);

	outputMarkdown = normalizeCommitMessage(commitMessage);
	renderOutput();
	const applyResult = await applyCommitMessageToVscode(commitMessage);
	statusEl.textContent = applyResult || 'Commit message generated and applied to VS Code.';
	void notifySlack('Commit Message Generation', 'Finished');
}

function updateProgress(progress: { text: string; progress?: number }): void {
	if (typeof progress.progress === 'number') {
		statusEl.textContent = `${progress.text} (${Math.round(progress.progress * 100)}%)`;
		return;
	}
	statusEl.textContent = progress.text;
}

function renderError(error: unknown): void {
	const message = error instanceof Error ? error.message : String(error);
	statusEl.textContent = message;
	if (message === 'Review cancelled.') {
		return;
	}
	setMcpStatus('error', 'MCP error');
	showMcpDetails(statusEl.textContent);
}

function resetOutput(): void {
	outputMarkdown = '';
	renderOutput();
	setActiveOutputTab('preview');
}

function appendOutput(token: string): void {
	outputMarkdown += token;
	renderOutput();
}

function appendReviewScore(scoreText: string): void {
	if (!scoreText.trim()) {
		return;
	}
	outputMarkdown += `\n\n---\n\n${scoreText.trim()}\n`;
	renderOutput();
}

function renderOutput(): void {
	outputEl.textContent = outputMarkdown;
	outputPreviewEl.innerHTML = renderMarkdown(outputMarkdown);
}

function setActiveOutputTab(tab: 'preview' | 'markdown' | 'chat'): void {
	const previewActive = tab === 'preview';
	const markdownActive = tab === 'markdown';
	const chatActive = tab === 'chat';

	outputPreviewEl.hidden = !previewActive;
	outputEl.hidden = !markdownActive;
	chatContainerEl.hidden = !chatActive;

	previewTabButton.classList.toggle('active', previewActive);
	markdownTabButton.classList.toggle('active', markdownActive);
	chatTabButton.classList.toggle('active', chatActive);

	previewTabButton.classList.toggle('ghost', !previewActive);
	markdownTabButton.classList.toggle('ghost', !markdownActive);
	chatTabButton.classList.toggle('ghost', !chatActive);

	if (chatActive) {
		chatInputEl.focus();
	}
}

async function handleChatSend(): Promise<void> {
	const text = chatInputEl.value.trim();
	if (!text) {
		return;
	}

	addChatMessage('user', text);
	chatInputEl.value = '';

	if (text === '/list' || isMcpCommand(text)) {
		try {
			await processMcpCommand(text);
		} catch (error) {
			addChatMessage('error', `Error: ${error instanceof Error ? error.message : String(error)}`);
		}
		return;
	}

	aiChatHistory.push({ role: 'user', content: text });

	try {
		await modelManager.ensureLoaded(modelSelect.value, updateProgress);
		const assistantMsg = document.createElement('div');
		assistantMsg.className = 'chat-message assistant';
		chatMessagesEl.appendChild(assistantMsg);
		chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;

		let fullResponse = '';
		await modelManager.chat(
			{
				modelId: modelSelect.value,
				messages: aiChatHistory,
			},
			(token) => {
				fullResponse += token;
				assistantMsg.textContent = fullResponse;
				chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
			},
		);
		aiChatHistory.push({ role: 'assistant', content: fullResponse });
	} catch (error) {
		addChatMessage('error', `Error: ${error instanceof Error ? error.message : String(error)}`);
	}
}

function isMcpCommand(text: string): boolean {
	// Matches tool_name {json_args} or just tool_name if it looks like a tool
	const firstSpace = text.indexOf(' ');
	const potentialName = firstSpace === -1 ? text : text.slice(0, firstSpace);
	return /^[a-z_][a-z0-9_]*$/.test(potentialName) && (firstSpace === -1 || text.slice(firstSpace).trim().startsWith('{'));
}

function addChatMessage(role: 'user' | 'assistant' | 'mcp' | 'system' | 'error', text: string): void {
	const msg = document.createElement('div');
	msg.className = `chat-message ${role}`;
	if (role === 'system') {
		msg.innerHTML = text;
	} else {
		msg.textContent = text;
	}
	chatMessagesEl.appendChild(msg);
	chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function clearChatHistory(): void {
	aiChatHistory = [
		{ role: 'system', content: 'You are a helpful AI assistant integrated into a code review browser extension.' },
	];
	// Remove all children except the first one (the initial system message)
	while (chatMessagesEl.children.length > 1) {
		chatMessagesEl.removeChild(chatMessagesEl.lastChild!);
	}
	statusEl.textContent = 'Chat history cleared.';
}

async function processMcpCommand(text: string): Promise<void> {
	if (text === '/list') {
		const response = await chrome.runtime.sendMessage({ type: 'LIST_MCP_TOOLS' });
		if (!response?.ok) {
			throw new Error(response?.error ?? 'Failed to list tools.');
		}

		const tools = response.data.tools ?? [];
		if (tools.length === 0) {
			addChatMessage('mcp', 'No tools found.');
			return;
		}

		const toolsList = tools.map((t: any) => `- ${t.name}: ${t.description}`).join('\n');
		addChatMessage('mcp', `Available Tools:\n${toolsList}`);
		return;
	}

	const firstSpace = text.indexOf(' ');
	const toolName = firstSpace === -1 ? text : text.slice(0, firstSpace);
	const argsStr = firstSpace === -1 ? '{}' : text.slice(firstSpace).trim();

	let args: Record<string, unknown> = {};
	try {
		args = JSON.parse(argsStr);
	} catch {
		throw new Error('Invalid JSON arguments. Usage: tool_name {"arg": "val"}');
	}

	const response = await chrome.runtime.sendMessage({
		type: 'CALL_MCP_TOOL',
		payload: { name: toolName, args },
	});

	if (!response?.ok) {
		throw new Error(response?.error ?? `Failed to call tool ${toolName}.`);
	}

	const resultText = response.data.content?.find((c: any) => c.type === 'text')?.text ?? 'No response text.';
	addChatMessage('mcp', resultText);
}

function getElement<T extends HTMLElement>(id: string): T {
	const element = document.getElementById(id);
	if (!element) {
		throw new Error(`Missing overlay element: ${id}`);
	}
	return element as T;
}

function truncateText(text: string, maxLength: number): string {
	if (text.length <= maxLength) {
		return text;
	}
	return `${text.slice(0, maxLength)}\n...`;
}

function setMcpStatus(state: 'checking' | 'connected' | 'error', text: string): void {
	mcpStatusChipEl.classList.remove('status-chip--checking', 'status-chip--connected', 'status-chip--error');
	mcpStatusChipEl.classList.add(`status-chip--${state}`);
	mcpStatusTextEl.textContent = text;
}

function showMcpDetails(details: string): void {
	mcpTestResultTextEl.textContent = details;
	mcpTestResultEl.hidden = false;
}

function hideMcpDetails(): void {
	mcpTestResultEl.hidden = true;
}

function normalizeCommitMessage(text: string): string {
	const trimmed = text.trim();
	if (!trimmed) {
		return 'No commit message was generated.';
	}

	return [
		'## Commit Message',
		'',
		'```text',
		trimmed,
		'```',
	].join('\n');
}

async function fetchReviewScore(reviewText: string): Promise<string> {
	const message: ScoreReviewMessage = {
		type: 'SCORE_REVIEW',
		payload: { reviewText },
	};
	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to score review via MCP.');
	}
	return String(response.data.scoreText ?? '');
}

async function appendScoreSafely(reviewText: string): Promise<void> {
	try {
		appendReviewScore(await fetchReviewScore(reviewText));
	} catch (error) {
		appendReviewScore(`## Review Score\n\nScoring failed: ${error instanceof Error ? error.message : String(error)}`);
	}
}

async function runCancelableReview(
	startMessage: string,
	input: {
		modelId: string;
		promptText: string;
		prTitle: string;
		prDescription: string;
		diff: string;
		promptMode?: 'default' | 'light-check';
		lightCheckCriteria?: string[];
	},
	completionMessage: string,
): Promise<void> {
	beginReviewRun(startMessage);

	try {
		statusEl.textContent = startMessage;
		const reviewText = await modelManager.reviewDiff(
			input,
			(token) => {
				appendOutput(token);
			},
			(progress) => {
				updateReviewProgress(progress);
			},
		);
		await appendScoreSafely(reviewText);
		statusEl.textContent = completionMessage;
		void notifySlack('Code Review', 'Finished');
	} finally {
		endReviewRun();
	}
}

function initializeBranchReviewControls(): void {
	branchPromptModeSelect.value = 'light-check';
	lightCheckCriteriaInput.value = loadStoredLightCheckCriteria().join('\n');
	updateLightCheckCriteriaVisibility();
	setConfigCollapsed(false);
}

function updateLightCheckCriteriaVisibility(): void {
	const isLightCheck = branchPromptModeSelect.value === 'light-check';
	lightCheckCriteriaField.hidden = !isLightCheck;
}

function getLightCheckCriteria(): string[] {
	return lightCheckCriteriaInput.value
		.split('\n')
		.map(line => line.trim())
		.filter(Boolean);
}

function persistLightCheckCriteria(): void {
	const criteria = getLightCheckCriteria();
	try {
		window.localStorage.setItem(
			LIGHT_CHECK_CRITERIA_STORAGE_KEY,
			JSON.stringify(criteria.length > 0 ? criteria : DEFAULT_LIGHT_CHECK_CRITERIA),
		);
	} catch {
		// Ignore localStorage write failures in the overlay.
	}
}

function loadStoredLightCheckCriteria(): string[] {
	try {
		const stored = window.localStorage.getItem(LIGHT_CHECK_CRITERIA_STORAGE_KEY);
		if (!stored) {
			return [...DEFAULT_LIGHT_CHECK_CRITERIA];
		}

		const parsed = JSON.parse(stored);
		if (Array.isArray(parsed)) {
			const criteria = parsed
				.map(value => typeof value === 'string' ? value.trim() : '')
				.filter(Boolean);
			if (criteria.length > 0) {
				return criteria;
			}
		}
	} catch {
		// Ignore localStorage read failures and fall back to defaults.
	}

	return [...DEFAULT_LIGHT_CHECK_CRITERIA];
}

function setConfigCollapsed(collapsed: boolean): void {
	configCollapsed = collapsed;
	configZoneEl.hidden = collapsed;
	toggleConfigButton.textContent = collapsed ? 'Show Config' : 'Hide Config';
	toggleConfigButton.setAttribute('aria-expanded', String(!collapsed));
}

function beginReviewRun(message: string): void {
	reviewRunnerEl.hidden = false;
	cancelReviewButton.disabled = false;
	reviewProgressLabelEl.textContent = message;
	reviewProgressBarEl.max = 1;
	reviewProgressBarEl.removeAttribute('value');
}

function endReviewRun(): void {
	reviewRunnerEl.hidden = true;
	cancelReviewButton.disabled = false;
}

function updateReviewProgress(progress: ReviewProgress): void {
	reviewProgressLabelEl.textContent = progress.message;
	if (progress.indeterminate || !progress.total || progress.total <= 0) {
		reviewProgressBarEl.max = 1;
		reviewProgressBarEl.removeAttribute('value');
		return;
	}

	reviewProgressBarEl.max = progress.total;
	reviewProgressBarEl.value = Math.min(progress.current ?? 0, progress.total);
}

async function applyCommitMessageToVscode(commitMessage: string): Promise<string> {
	const message: ApplyCommitMessageMessage = {
		type: 'APPLY_COMMIT_MESSAGE',
		payload: {
			host: pageContext?.host,
			owner: pageContext?.owner,
			repo: pageContext?.repo,
			commitMessage,
		},
	};
	const response = await chrome.runtime.sendMessage(message);
	if (!response?.ok) {
		throw new Error(response?.error ?? 'Failed to apply commit message to VS Code.');
	}
	return String(response.data.resultText ?? '');
}

async function notifySlack(task: string, status: string): Promise<void> {
	try {
		const response = await chrome.runtime.sendMessage({
			type: 'NOTIFY_SLACK',
			payload: {
				task,
				status,
				repo: pageContext ? `${pageContext.owner}/${pageContext.repo}` : undefined,
				pr: pageContext ? `${pageContext.owner}/${pageContext.repo}#${pageContext.baseRef}->${pageContext.headRef}` : undefined,
			},
		});

		if (response && !response.ok) {
			console.error('Slack notification error:', response.error);
		}
	} catch (error) {
		console.error('Failed to send Slack notification message:', error);
	}
}

function renderMarkdown(markdown: string): string {
	if (!markdown.trim()) {
		return '<p>No review output yet.</p>';
	}

	const codeBlocks: string[] = [];
	let text = escapeHtml(markdown).replace(/```([\w-]*)\n([\s\S]*?)```/g, (_match, language, code) => {
		const index = codeBlocks.push(
			`<pre><code class="language-${language || 'plain'}">${code.trim()}</code></pre>`,
		) - 1;
		return `@@CODEBLOCK_${index}@@`;
	});

	const lines = text.split('\n');
	const html: string[] = [];
	let paragraph: string[] = [];
	let listItems: string[] = [];
	let listType: 'ul' | 'ol' | null = null;

	const flushParagraph = (): void => {
		if (paragraph.length === 0) {
			return;
		}
		html.push(`<p>${applyInlineMarkdown(paragraph.join(' '))}</p>`);
		paragraph = [];
	};

	const flushList = (): void => {
		if (listItems.length === 0 || !listType) {
			return;
		}
		html.push(`<${listType}>${listItems.join('')}</${listType}>`);
		listItems = [];
		listType = null;
	};

	for (const rawLine of lines) {
		const line = rawLine.trimEnd();
		const trimmed = line.trim();

		if (!trimmed) {
			flushParagraph();
			flushList();
			continue;
		}

		if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) {
			flushParagraph();
			flushList();
			html.push(trimmed);
			continue;
		}

		const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
		if (heading) {
			flushParagraph();
			flushList();
			const level = heading[1].length;
			html.push(`<h${level}>${applyInlineMarkdown(heading[2])}</h${level}>`);
			continue;
		}

		const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
		if (ulMatch) {
			flushParagraph();
			if (listType && listType !== 'ul') {
				flushList();
			}
			listType = 'ul';
			listItems.push(`<li>${applyInlineMarkdown(ulMatch[1])}</li>`);
			continue;
		}

		const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
		if (olMatch) {
			flushParagraph();
			if (listType && listType !== 'ol') {
				flushList();
			}
			listType = 'ol';
			listItems.push(`<li>${applyInlineMarkdown(olMatch[1])}</li>`);
			continue;
		}

		const blockquote = trimmed.match(/^&gt;\s?(.*)$/);
		if (blockquote) {
			flushParagraph();
			flushList();
			html.push(`<blockquote>${applyInlineMarkdown(blockquote[1])}</blockquote>`);
			continue;
		}

		flushList();
		paragraph.push(trimmed);
	}

	flushParagraph();
	flushList();

	return html
		.join('\n')
		.replace(/@@CODEBLOCK_(\d+)@@/g, (_match, index) => codeBlocks[Number(index)] ?? '');
}

function applyInlineMarkdown(text: string): string {
	return text
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
		.replace(/`([^`]+)`/g, '<code>$1</code>');
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
