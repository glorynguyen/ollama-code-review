import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runGitCommand } from '../commands/uiHelpers';

suite('runGitCommand', () => {
	let repo: string;
	const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });

	setup(() => {
		repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-git-'));
		git('init', '-q');
		git('config', 'user.email', 'test@example.com');
		git('config', 'user.name', 'Test');
		git('config', 'commit.gpgsign', 'false');
		git('commit', '-q', '--allow-empty', '-m', 'init');
	});

	teardown(() => fs.rmSync(repo, { recursive: true, force: true }));

	test('does not run shell syntax embedded in a branch name', async () => {
		const branch = 'x;mkdir${IFS}PWNED';
		git('branch', branch);
		await runGitCommand(repo, ['diff', `HEAD...${branch}`]);
		assert.strictEqual(fs.existsSync(path.join(repo, 'PWNED')), false);
	});

	test('keeps a commit message with spaces and metacharacters intact', async () => {
		const message = 'fix: handle "quotes" & $(echo nope); done';
		await runGitCommand(repo, ['commit', '--allow-empty', '-m', message]);
		const actual = await runGitCommand(repo, ['log', '-1', '--format=%s']);
		assert.strictEqual(actual.trim(), message);
	});
});
