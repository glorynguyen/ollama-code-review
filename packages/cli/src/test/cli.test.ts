import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as childProcess from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PROVIDER_ID_LIST } from '../providerMetadata';

const cliPath = path.resolve(__dirname, '..', 'index.js');
const benchmarkCliPath = path.resolve(__dirname, '..', 'benchmarkCli.js');
const credentialEnvironmentKeys = [
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'MISTRAL_API_KEY',
  'GLM_API_KEY',
  'MINIMAX_API_KEY',
  'OCR_OPENAI_COMPATIBLE_API_KEY',
] as const;

function offlineEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of credentialEnvironmentKeys) {
    delete env[key];
  }
  env.HTTP_PROXY = 'http://127.0.0.1:9';
  env.HTTPS_PROXY = 'http://127.0.0.1:9';
  env.NO_PROXY = '';
  return env;
}

function runNode(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return childProcess.spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env,
  });
}

test('CLI help works offline and lists every provider', () => {
  const result = runNode(cliPath, ['--help'], offlineEnvironment());
  assert.strictEqual(result.status, 0, result.stderr);
  for (const provider of PROVIDER_ID_LIST.split('|')) {
    assert.ok(result.stdout.includes(provider), `Missing provider ${provider} in help`);
  }
});

test('benchmark help works offline without running live cases', () => {
  const result = runNode(benchmarkCliPath, ['--help'], offlineEnvironment());
  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(result.stdout, /Run an opt-in live review benchmark/);
  assert.match(result.stdout, /Provider:/);
});

test('CLI reports missing cloud credentials without network access', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-cli-offline-'));
  try {
    const diffPath = path.join(directory, 'change.diff');
    fs.writeFileSync(diffPath, 'diff --git a/src/example.ts b/src/example.ts\n');
    const cases = [
      { provider: 'claude', variable: 'ANTHROPIC_API_KEY' },
      { provider: 'gemini', variable: 'GEMINI_API_KEY' },
      { provider: 'mistral', variable: 'MISTRAL_API_KEY' },
      { provider: 'glm', variable: 'GLM_API_KEY' },
      { provider: 'minimax', variable: 'MINIMAX_API_KEY' },
    ] as const;
    for (const { provider, variable } of cases) {
      const result = runNode(
        cliPath,
        ['--provider', provider, '--diff-file', diffPath],
        offlineEnvironment(),
      );
      assert.strictEqual(result.status, 2, `${provider}: ${result.stderr}`);
      assert.match(result.stderr, new RegExp(variable));
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
