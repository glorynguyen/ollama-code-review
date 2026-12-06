import * as path from 'path';
import * as vscode from 'vscode';
import { type CommandContext } from './commandContext';
import { buildCycloneDx, parsePackageLock } from '../supplyChain';

export function registerSupplyChainCommands(_commandContext: CommandContext): vscode.Disposable[] {
	const exportSbomCommand = vscode.commands.registerCommand(
		'ollama-code-review.exportSbom',
		async () => {
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				vscode.window.showWarningMessage('Open a workspace folder first.');
				return;
			}

			const lockUri = vscode.Uri.joinPath(folder.uri, 'package-lock.json');
			let lockfileText: string;
			try {
				lockfileText = Buffer.from(await vscode.workspace.fs.readFile(lockUri)).toString('utf8');
			} catch {
				vscode.window.showWarningMessage('No package-lock.json found in the workspace root.');
				return;
			}

			const components = parsePackageLock(lockfileText);
			if (components.length === 0) {
				vscode.window.showWarningMessage('No packages found in package-lock.json.');
				return;
			}

			let name = path.basename(folder.uri.fsPath);
			let version = '0.0.0';
			try {
				const packageUri = vscode.Uri.joinPath(folder.uri, 'package.json');
				const packageJson = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(packageUri)).toString('utf8')) as { name?: string; version?: string };
				name = packageJson.name ?? name;
				version = packageJson.version ?? version;
			} catch { /* use folder defaults */ }

			const bom = buildCycloneDx(components, { name, version });
			const defaultUri = vscode.Uri.joinPath(folder.uri, 'sbom.cdx.json');
			const target = await vscode.window.showSaveDialog({
				defaultUri,
				filters: { 'CycloneDX JSON': ['json'] },
				title: 'Export CycloneDX SBOM',
			});
			if (!target) { return; }

			await vscode.workspace.fs.writeFile(target, Buffer.from(JSON.stringify(bom, null, 2) + '\n', 'utf8'));
			vscode.window.showInformationMessage('Exported SBOM with ' + components.length + ' components to ' + path.basename(target.fsPath) + '.');
		},
	);

	return [exportSbomCommand];
}
