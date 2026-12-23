import * as vscode from 'vscode';
import * as path from 'path';
import { ReleaseService, Commit, ConflictState } from './releaseService';
import { ADOProvider } from './adoProvider';
import { getReleaseWebviewHtml as getReleaseWebviewHtmlTemplate } from './releaseWebviewHtml';

interface GitBranch {
    name?: string;
    remote?: boolean;
}

interface GitRepository {
    rootUri: vscode.Uri;
    getBranches(query: { remote: boolean }): Promise<GitBranch[]>;
    fetch(options?: { remote: string }): Promise<void>;
    state: {
        HEAD?: {
            name?: string;
        };
    };
}

interface GitAPI {
    repositories: GitRepository[];
}

interface ReleaseHistory {
    [branchName: string]: {
        created?: string;
        base?: string;
        commits: string[];
        notes?: string;
    };
}

interface ReleaseMapping {
    [ticketId: string]: {
        id: string;
        title: string;
        commits: string[];
    };
}

interface AdoStatus {
    orgUrl: string;
    project: string;
    repoId: string;
    hasToken: boolean;
    isConfigured: boolean;
    isConnected: boolean;
}

export class ReleaseWebviewPanel {
    public static currentPanel: ReleaseWebviewPanel | undefined;
    private readonly _panel: vscode.WebviewPanel;
    private readonly _extensionContext: vscode.ExtensionContext;
    private _disposables: vscode.Disposable[] = [];
    private _releaseService: ReleaseService;
    private _adoProvider: ADOProvider | undefined;
    private _sourceBranch: string | undefined;
    private _targetBranch: string | undefined;
    private _isUpdating: boolean = false;
    private _currentConflictState: ConflictState | undefined;
    private readonly _outputChannel: vscode.OutputChannel;

    private constructor(panel: vscode.WebviewPanel, context: vscode.ExtensionContext, workspaceRoot: string) {
        this._panel = panel;
        this._extensionContext = context;
        this._releaseService = new ReleaseService(workspaceRoot);
        this._outputChannel = vscode.window.createOutputChannel('Ollama Code Review - Release Orchestrator');
        
        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
        this._panel.webview.onDidReceiveMessage(
            async message => {
                switch (message.command) {
                    case 'webviewReady':
                        await this._postAdoStatus();
                        this._updateData();
                        return;
                    case 'getAdoStatus':
                        await this._postAdoStatus();
                        return;
                    case 'saveAdoToken':
                        if (typeof message.token !== 'string' || !message.token.trim()) {
                            this._panel.webview.postMessage({ command: 'adoStatusResult', success: false, message: 'Enter an Azure DevOps PAT before saving.' });
                            return;
                        }
                        await this._extensionContext.secrets.store('ado.token', message.token.trim());
                        await this._initializeProvider();
                        await this._postAdoStatus('Azure DevOps PAT saved securely.');
                        return;
                    case 'testAdoConnection':
                        await this._testAdoConnection();
                        return;
                    case 'openAdoSettings':
                        await vscode.commands.executeCommand('workbench.action.openSettings', 'ollama-code-review.ado');
                        return;
                    case 'openDiff':
                        try {
                            const doc = await vscode.workspace.openTextDocument({
                                content: message.diff,
                                language: 'diff'
                            });
                            await vscode.window.showTextDocument(doc);
                        } catch (e) {
                            vscode.window.showErrorMessage('Failed to open diff in editor: ' + e);
                        }
                        return;
                    case 'refreshData':
                        this._updateData();
                        return;
                    case 'saveMapping':
                        await this._extensionContext.workspaceState.update('releaseMapping', message.data);
                        return;
                    case 'saveAvailability':
                        if (typeof message.targetBranch === 'string') {
                            const availabilityByBranch = this._extensionContext.workspaceState.get<Record<string, Record<string, string>>>('commitAvailability', {});
                            availabilityByBranch[message.targetBranch] = message.data;
                            await this._extensionContext.workspaceState.update('commitAvailability', availabilityByBranch);
                        } else {
                            await this._extensionContext.workspaceState.update('commitAvailability', message.data);
                        }
                        return;
                    case 'getCommitBody':
                        if (typeof message.hash !== 'string') {return;}
                        try {
                            const body = await this._releaseService.getCommitBody(message.hash);
                            this._panel.webview.postMessage({ command: 'commitBody', data: body, hash: message.hash });
                        } catch (e) {
                            this._panel.webview.postMessage({ command: 'error', message: 'Failed to fetch commit body' });
                        }
                        return;
                    case 'getPRDiff':
                        if (typeof message.source !== 'string' || typeof message.target !== 'string') {return;}
                        try {
                            const diff = await this._releaseService.getPRDiff(message.source, message.target);
                            this._panel.webview.postMessage({ command: 'prDiff', data: diff, source: message.source, target: message.target });
                        } catch (e) {
                            this._panel.webview.postMessage({ command: 'error', message: 'Failed to fetch PR diff' });
                        }
                        return;
                    case 'getTicketDetailsBulk':
                        if (!Array.isArray(message.ids) || message.ids.length === 0) {
                            return;
                        }
                        if (this._adoProvider) {
                            try {
                                const tickets = await this._adoProvider.getTicketDetailsBulk(message.ids);
                                this._panel.webview.postMessage({ command: 'ticketDetailsBulk', data: tickets });
                            } catch (e) {
                                console.error('[ReleaseOrchestrator] Bulk lookup failed:', e);
                                this._panel.webview.postMessage({ command: 'error', message: 'Failed to fetch ticket details' });
                            }
                        }
                        return;
                    case 'appendRelease':
                        if (typeof message.branchName !== 'string' || !Array.isArray(message.hashes) || typeof message.baseBranch !== 'string') {
                            this._panel.webview.postMessage({ command: 'error', message: 'Invalid appendRelease message format' });
                            return;
                        }
                        const appendResult = await this._releaseService.appendToRelease(message.branchName, message.hashes, message.baseBranch);
                        if (appendResult.requiresConflictResolution) {
                            this._currentConflictState = appendResult.conflictState;
                        }
                        if (appendResult.success) {
                            const history = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                            if (history[message.branchName]) {
                                history[message.branchName].commits = [...new Set([...(history[message.branchName].commits || []), ...message.hashes])];
                                history[message.branchName].base = history[message.branchName].base || message.baseBranch;
                                history[message.branchName].created = history[message.branchName].created || new Date().toISOString();
                                await this._extensionContext.workspaceState.update('releaseHistory', history);
                            }
                        }
                        this._panel.webview.postMessage({ command: 'releaseResult', data: appendResult });
                        return;
                    case 'saveReleaseNotes':
                        const notesHistory = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                        if (notesHistory[message.branchName]) {
                            notesHistory[message.branchName].notes = message.notes;
                            await this._extensionContext.workspaceState.update('releaseHistory', notesHistory);
                            this._panel.webview.postMessage({ command: 'notesSaved', success: true });
                        }
                        return;
                    case 'deleteRelease':
                        const delHistory = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                        delete delHistory[message.branchName];
                        await this._extensionContext.workspaceState.update('releaseHistory', delHistory);
                        this._panel.webview.postMessage({ command: 'releaseDeleted', success: true });
                        return;
                    case 'resolveConflict':
                        if (!this._currentConflictState || typeof message.filename !== 'string' || typeof message.resolvedContent !== 'string') {
                            this._panel.webview.postMessage({ command: 'releaseResult', data: { success: false, message: 'Invalid conflict resolution request' } });
                            return;
                        }
                        {
                            const previousState = this._currentConflictState;
                            const result = await this._releaseService.resolveConflictFile(previousState, message.filename, message.resolvedContent);
                            if (result.requiresConflictResolution) {
                                this._currentConflictState = result.conflictState;
                            } else if (result.success) {
                                this._currentConflictState = undefined;
                                const history = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                                const branchName = previousState.branchName;
                                const existing = history[branchName];
                                const commits = previousState.isAppending
                                    ? [...new Set([...(existing?.commits || []), ...previousState.selectedHashes])]
                                    : previousState.selectedHashes;
                                history[branchName] = {
                                    created: existing?.created || new Date().toISOString(),
                                    base: existing?.base || previousState.baseBranch,
                                    commits,
                                    notes: existing?.notes || ''
                                };
                                await this._extensionContext.workspaceState.update('releaseHistory', history);
                            }
                            this._panel.webview.postMessage({ command: 'releaseResult', data: result });
                        }
                        return;
                    case 'abortCherryPick':
                        {
                            const result = await this._releaseService.abortCherryPick();
                            this._currentConflictState = undefined;
                            this._panel.webview.postMessage({ command: 'releaseResult', data: result });
                        }
                        return;
                    case 'simulateCherryPick':
                        {
                            if (!Array.isArray(message.hashes) || message.hashes.length === 0) {
                                this._panel.webview.postMessage({ command: 'simulationResult', data: { success: false, message: 'No commits selected', totalSimulated: 0 } });
                                return;
                            }
                            if (typeof message.baseBranch !== 'string' || !message.baseBranch.trim()) {
                                this._panel.webview.postMessage({ command: 'simulationResult', data: { success: false, message: 'No target branch specified', totalSimulated: 0 } });
                                return;
                            }
                            try {
                                const result = await this._releaseService.simulateCherryPicks(message.hashes, message.baseBranch);
                                this._panel.webview.postMessage({ command: 'simulationResult', data: result });
                            } catch (e) {
                                this._panel.webview.postMessage({ command: 'simulationResult', data: { success: false, message: `Simulation error: ${e instanceof Error ? e.message : String(e)}`, totalSimulated: 0 } });
                            }
                        }
                        return;
                    case 'getBranches':
                        try {
                            const gitAPI = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1) as GitAPI;
                            const repo = gitAPI?.repositories?.[0];
                            if (repo) {
                                if (message.refresh) {
                                    await repo.fetch();
                                }
                                const branches = await repo.getBranches({ remote: true });
                                const names = branches.map((b: GitBranch) => b.name || '').filter(Boolean);
                                this._panel.webview.postMessage({ command: 'branchList', data: names });
                            }
                        } catch (e) {
                            this._panel.webview.postMessage({ command: 'error', message: 'Failed to fetch branches' });
                        }
                        return;
                    case 'getPullRequests':
                        if (typeof message.targetBranch !== 'string') {return;}
                        if (this._adoProvider) {
                            try {
                                const prs = await this._adoProvider.getPullRequests(message.targetBranch);
                                this._panel.webview.postMessage({ command: 'pullRequests', data: prs });
                            } catch (e) {
                                this._panel.webview.postMessage({ command: 'error', message: 'Failed to fetch PRs' });
                            }
                        }
                        return;
                    case 'lookupTicket':
                        if (typeof message.id !== 'string' || !message.id.trim()) {
                            this._panel.webview.postMessage({ command: 'error', message: 'Invalid ticket ID' });
                            return;
                        }
                        if (!this._adoProvider) {
                            const action = await vscode.window.showErrorMessage('Azure DevOps PAT not found or configuration incomplete.', 'Set Token');
                            if (action === 'Set Token') {
                                vscode.commands.executeCommand('ollama-code-review.setAdoToken');
                            }
                            return;
                        }
                        try {
                            const ticket = await this._adoProvider.lookupTicket(message.id);
                            this._panel.webview.postMessage({ command: 'ticketDetails', data: ticket });
                        } catch (e) {
                            console.error('[ReleaseOrchestrator] Lookup failed:', e);
                            // Fallback for manual entry if ticket not found in ADO
                            this._panel.webview.postMessage({ 
                                command: 'ticketDetails', 
                                data: { id: message.id, title: 'Manual Entry', state: 'Unknown' } 
                            });
                        }
                        return;
                    case 'searchTickets':
                        if (typeof message.query !== 'string' || !message.query.trim()) {
                            return;
                        }
                        if (this._adoProvider) {
                            try {
                                const results = await this._adoProvider.searchTicketsByTitle(message.query);
                                this._panel.webview.postMessage({ command: 'searchResults', data: results });
                            } catch (e) {
                                console.error('[ReleaseOrchestrator] Search failed:', e);
                                this._panel.webview.postMessage({ command: 'error', message: 'Failed to search tickets' });
                            }
                        }
                        return;
                    case 'selectBranch':
                        if (message.type !== 'source' && message.type !== 'target') {
                            this._panel.webview.postMessage({ command: 'error', message: 'Invalid branch type' });
                            return;
                        }
                        try {
                            const gitAPI = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1) as GitAPI;
                            const repo = gitAPI?.repositories?.[0];
                            if (repo) {
                                const branches = await repo.getBranches({ remote: true });
                                const localBranches = await repo.getBranches({ remote: false });
                                const allBranchNames = [...new Set([
                                    ...localBranches.map((b: GitBranch) => b.name || ''),
                                    ...branches.map((b: GitBranch) => b.name || '')
                                ])].filter(Boolean).sort();

                                const selected = await vscode.window.showQuickPick(allBranchNames, {
                                    placeHolder: `Select ${message.type} branch`
                                });

                                if (selected) {
                                    if (message.type === 'source') {
                                        this._sourceBranch = selected;
                                    } else {
                                        this._targetBranch = selected;
                                    }
                                    this._updateData();
                                }
                            }
                        } catch (e) {
                            console.error('[ReleaseOrchestrator] Branch selection failed:', e);
                            vscode.window.showErrorMessage('Failed to fetch branches');
                        }
                        return;
                    case 'createRelease':
                        if (typeof message.branchName !== 'string' || !message.branchName.trim()) {
                            this._panel.webview.postMessage({ command: 'error', message: 'Invalid release branch name' });
                            return;
                        }
                        if (!Array.isArray(message.hashes) || message.hashes.length === 0) {
                            this._panel.webview.postMessage({ command: 'error', message: 'No commits selected for release' });
                            return;
                        }

                        if (!message.force) {
                            const risks = await this._releaseService.analyzeDependencyRisks(message.hashes, message.baseBranch, this._sourceBranch || 'develop');
                            if (risks.length > 0) {
                                this._panel.webview.postMessage({ 
                                    command: 'releaseResult', 
                                    data: { success: false, requiresConfirmation: true, risks: risks } 
                                });
                                return;
                            }
                        }
                        try {
                            const result = await this._releaseService.executeCherryPick(message.branchName, message.hashes, message.baseBranch);
                            if (result.requiresConflictResolution) {
                                this._currentConflictState = result.conflictState;
                            }
                            if (result.success) {
                                const history = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                                history[message.branchName] = {
                                    created: new Date().toISOString(),
                                    base: message.baseBranch,
                                    commits: message.hashes,
                                    notes: ''
                                };
                                await this._extensionContext.workspaceState.update('releaseHistory', history);
                            }
                            this._panel.webview.postMessage({ command: 'releaseResult', data: result });
                        } catch (e) {
                            console.error('[ReleaseOrchestrator] Release creation failed:', e);
                            this._panel.webview.postMessage({ 
                                command: 'releaseResult', 
                                data: { success: false, error: 'Failed to create release. Check the output for details.' } 
                            });
                        }
                        return;
                }
            },
            null,
            this._disposables
        );
    }

    private async _initializeProvider() {
        const config = vscode.workspace.getConfiguration('ollama-code-review.ado');
        const orgUrl = config.get<string>('orgUrl');
        const project = config.get<string>('project');
        const repoId = config.get<string>('repoId');
        const token = (await this._extensionContext.secrets.get('ado.token'))?.trim();

        this._adoProvider = undefined;
        if (orgUrl && project && token && repoId) {
            this._adoProvider = new ADOProvider(orgUrl, project, token, repoId);
        }
    }

    private async _getAdoStatus(): Promise<AdoStatus> {
        const config = vscode.workspace.getConfiguration('ollama-code-review.ado');
        const orgUrl = config.get<string>('orgUrl') || '';
        const project = config.get<string>('project') || '';
        const repoId = config.get<string>('repoId') || '';
        const token = await this._extensionContext.secrets.get('ado.token');
        const isConfigured = Boolean(orgUrl && project && repoId);

        return {
            orgUrl,
            project,
            repoId,
            hasToken: Boolean(token),
            isConfigured,
            isConnected: Boolean(isConfigured && token && this._adoProvider)
        };
    }

    private async _postAdoStatus(message?: string) {
        const status = await this._getAdoStatus();
        this._panel.webview.postMessage({ command: 'adoStatus', data: status, message });
    }

    private _appendAdoTestLog(message: string, level: 'info' | 'success' | 'error' = 'info', clear = false) {
        const line = `[${new Date().toISOString()}] [ADO PAT Test] ${message}`;
        this._outputChannel.appendLine(line);
        this._panel.webview.postMessage({
            command: 'adoTestLog',
            level,
            message,
            timestamp: new Date().toLocaleTimeString(),
            clear
        });
    }

    private async _testAdoConnection() {
        this._appendAdoTestLog('Starting Azure DevOps PAT connection test.', 'info', true);
        await this._initializeProvider();
        const status = await this._getAdoStatus();
        this._appendAdoTestLog(`Configuration loaded: orgUrl=${status.orgUrl || '(missing)'}, project=${status.project || '(missing)'}, repoId=${status.repoId || '(missing)'}, pat=${status.hasToken ? 'present' : 'missing'}.`);

        if (!status.isConfigured) {
            this._appendAdoTestLog('Stopped before API request: org URL, project, or repository setting is missing.', 'error');
            this._outputChannel.show(true);
            this._panel.webview.postMessage({
                command: 'adoStatusResult',
                success: false,
                message: 'Azure DevOps settings are incomplete. Set org URL, project, and repository first.'
            });
            await this._postAdoStatus();
            return;
        }

        if (!status.hasToken || !this._adoProvider) {
            this._appendAdoTestLog('Stopped before API request: Azure DevOps PAT is missing from VS Code Secrets.', 'error');
            this._outputChannel.show(true);
            this._panel.webview.postMessage({
                command: 'adoStatusResult',
                success: false,
                message: 'Azure DevOps PAT is missing.'
            });
            await this._postAdoStatus();
            return;
        }

        try {
            this._appendAdoTestLog('Sending repository lookup request to Azure DevOps.');
            await this._adoProvider.testConnection();
            this._appendAdoTestLog('Azure DevOps accepted the PAT and repository lookup succeeded.', 'success');
            this._panel.webview.postMessage({
                command: 'adoStatusResult',
                success: true,
                message: 'Azure DevOps connection looks good.'
            });
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            this._appendAdoTestLog(`Connection test failed: ${message}`, 'error');
            if (error instanceof Error && error.stack) {
                this._outputChannel.appendLine(error.stack);
            }
            this._outputChannel.show(true);
            this._panel.webview.postMessage({
                command: 'adoStatusResult',
                success: false,
                message
            });
        }
        await this._postAdoStatus();
    }

    public static async createOrShow(context: vscode.ExtensionContext) {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;
        
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            vscode.window.showErrorMessage('Please open a workspace to use the Release Orchestrator.');
            return;
        }
        const workspaceRoot = workspaceFolders[0].uri.fsPath;

        if (ReleaseWebviewPanel.currentPanel) {
            ReleaseWebviewPanel.currentPanel._panel.reveal(column);
            return;
        }

        const panel = vscode.window.createWebviewPanel(
            'releaseMapper',
            'AI Release Orchestrator',
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.file(path.join(context.extensionUri.fsPath, 'media'))]
            }
        );

        const instance = new ReleaseWebviewPanel(panel, context, workspaceRoot);
        await instance._initializeProvider();
        await instance._update();
        ReleaseWebviewPanel.currentPanel = instance;
    }

    private async _update() {
        const styleUri = this._panel.webview.asWebviewUri(vscode.Uri.joinPath(this._extensionContext.extensionUri, 'media', 'diff2html.min.css'));
        const coreScriptUri = this._panel.webview.asWebviewUri(vscode.Uri.joinPath(this._extensionContext.extensionUri, 'media', 'diff2html.min.js'));
        const scriptUri = this._panel.webview.asWebviewUri(vscode.Uri.joinPath(this._extensionContext.extensionUri, 'media', 'diff2html-ui.min.js'));

        this._panel.title = 'AI Release Orchestrator';
        this._panel.webview.html = this._getHtmlForWebview(this._panel.webview, styleUri, coreScriptUri, scriptUri);
    }

    private async _updateData() {
        if (this._isUpdating) {
            return;
        }

        this._isUpdating = true;
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Comparing branches...",
            cancellable: false
        }, async (progress) => {
            try {
                const config = vscode.workspace.getConfiguration('ollama-code-review');
                const defaultBaseBranch = config.get<string>('defaultBaseBranch', 'main');
                
                const gitAPI = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1) as GitAPI;
                const repo = gitAPI?.repositories?.find((r: GitRepository) => r.rootUri.fsPath === this._releaseService.getWorkspaceRoot()) || gitAPI?.repositories?.[0];
                
                if (!repo) {
                    throw new Error('Git repository not found for this workspace.');
                }

                const sourceBranch = this._sourceBranch || repo?.state.HEAD?.name || 'develop';
                const targetBranch = this._targetBranch || defaultBaseBranch;

                this._sourceBranch = sourceBranch;
                this._targetBranch = targetBranch;

                // Try to fetch both branches if they are remotes
                if (sourceBranch.includes('/') || targetBranch.includes('/')) {
                    progress.report({ message: 'Fetching remotes...' });
                    try {
                        const remote = sourceBranch.split('/')[0] || targetBranch.split('/')[0] || 'origin';
                        await repo.fetch({ remote });
                    } catch (e) {
                        console.error('Fetch failed, continuing with local data', e);
                    }
                }

                progress.report({ message: 'Analyzing differences...' });
                const uniqueHashes = await this._releaseService.getUniqueHashesByContent(targetBranch, sourceBranch);
                const rawCommits = await this._releaseService.getCommits(sourceBranch, targetBranch);
                const targetMessages = await this._releaseService.getBranchCommitMessages(targetBranch);
                
                console.log(`[ReleaseOrchestrator] Raw Commits: ${rawCommits.length}`);
                console.log(`[ReleaseOrchestrator] Unique Hashes (git cherry): ${uniqueHashes.size}`);
                console.log(`[ReleaseOrchestrator] Target Branch Messages: ${targetMessages.size}`);

                const candidates: Commit[] = [];
                for (const c of rawCommits) {
                    const isUniqueHash = uniqueHashes.has(c.hash) || uniqueHashes.has(c.hash.substring(0, 7));
                    const isNewMessage = !targetMessages.has(c.message);
                    
                    if (isUniqueHash && isNewMessage) {
                        const hasChanges = await this._releaseService.hasCodeChanges(c.hash);
                        if (hasChanges) {
                            candidates.push(c);
                        } else {
                            console.log(`[ReleaseOrchestrator] Skipping commit ${c.hash.substring(0,7)}: No code changes detected ("${c.message}")`);
                        }
                    } else {
                        if (!isUniqueHash) {console.log(`[ReleaseOrchestrator] Skipping commit ${c.hash.substring(0,7)}: Already in target (by content) ("${c.message}")`);}
                        if (!isNewMessage) {console.log(`[ReleaseOrchestrator] Skipping commit ${c.hash.substring(0,7)}: Already in target (by message) ("${c.message}")`);}
                    }
                    
                    if (candidates.length >= 50) {break;}
                }
                
                console.log(`[ReleaseOrchestrator] Final Candidates Selected: ${candidates.length}`);

                if (candidates.length === 0 && rawCommits.length > 0) {
                    // If no content-unique commits, but there are new commits, maybe they are all already cherry-picked?
                    // We'll show a hint in the UI later, but for now just send empty list.
                }

                progress.report({ message: 'Processing commit details...' });
                const processedCommits = await this._releaseService.processUniqueCommits(candidates, targetBranch);
                const mapping = this._extensionContext.workspaceState.get<ReleaseMapping>('releaseMapping', {});
                const availabilityState = this._extensionContext.workspaceState.get<Record<string, any>>('commitAvailability', {});
                const looksBranchScoped = availabilityState[targetBranch] && typeof availabilityState[targetBranch] === 'object';
                const availabilityMap = looksBranchScoped ? availabilityState[targetBranch] : availabilityState;
                const releaseHistory = this._extensionContext.workspaceState.get<ReleaseHistory>('releaseHistory', {});
                
                const adoConfigRaw = vscode.workspace.getConfiguration('ollama-code-review.ado');
                const orgUrl = adoConfigRaw.get<string>('orgUrl') || '';
                const project = adoConfigRaw.get<string>('project') || '';

                // Basic sanitization for UI display
                const sanitizedOrgUrl = orgUrl.replace(/[^-a-zA-Z0-9:\/._]/g, '');
                const sanitizedProject = project.replace(/[^a-zA-Z0-9\s-_]/g, '');

                this._panel.webview.postMessage({ 
                    command: 'initData', 
                    commits: processedCommits, 
                    mapping: mapping, 
                    availability: availabilityMap,
                    releaseHistory,
                    adoConfig: { orgUrl: sanitizedOrgUrl, project: sanitizedProject },
                    sourceBranch, 
                    targetBranch 
                });
            } catch (e: any) {
                console.error('[ReleaseOrchestrator] Update failed:', e);
                this._panel.webview.postMessage({ 
                    command: 'error', 
                    message: 'Failed to update release data. Please check your git configuration and branch selection.' 
                });
            } finally {
                this._isUpdating = false;
            }
        });
    }

    private _getHtmlForWebview(webview: vscode.Webview, styleUri: vscode.Uri, coreScriptUri: vscode.Uri, scriptUri: vscode.Uri) {
        const nonce = getNonce();
        
        return getReleaseWebviewHtmlTemplate({ value0: (webview.cspSource), value1: (nonce), value2: (webview.cspSource), value3: (webview.cspSource), value4: (styleUri), value5: (nonce), value6: (coreScriptUri), value7: (nonce), value8: (scriptUri), value9: (new Date().toISOString().slice(0, 10).replace(/-/g, '')), value10: (nonce) });
    }

    public dispose() {
        ReleaseWebviewPanel.currentPanel = undefined;
        this._panel.dispose();
        this._outputChannel.dispose();
        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }
}

function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}
