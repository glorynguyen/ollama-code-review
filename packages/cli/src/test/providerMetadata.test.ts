import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { PROVIDER_METADATA_LIST } from '../providerMetadata';

const providers = PROVIDER_METADATA_LIST;
const documentationFiles = [
  'README.md',
  'ci-templates/README.md',
  'docs-site/docs/features/ci-cd.md',
  'packages/cli/README.md',
] as const;

function findRepositoryRoot(start: string): string {
  let current = start;
  while (true) {
    if (fs.existsSync(path.join(current, 'packages/cli/package.json'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error('Unable to find repository root');
    }
    current = parent;
  }
}

const repositoryRoot = findRepositoryRoot(__dirname);

function readDocumentation(file: string): string {
  return fs.readFileSync(path.join(repositoryRoot, file), 'utf8');
}

function hasCode(content: string, value: string): boolean {
  return content.includes('`' + value + '`');
}

for (const file of documentationFiles) {
  test(`${file} documents all provider metadata`, () => {
    const content = readDocumentation(file);
    for (const provider of providers) {
      assert.ok(
        hasCode(content, provider.id),
        `${file} is missing provider ${provider.label} (${provider.id})`,
      );
      for (const variable of [provider.apiKeyEnv, provider.endpointEnv, provider.modelEnv]) {
        if (variable) {
          assert.ok(
            hasCode(content, variable),
            `${file} is missing environment variable ${variable}`,
          );
        }
      }
    }
  });
}

test('CI template guide documents provider flags', () => {
  const content = readDocumentation('ci-templates/README.md');
  for (const provider of providers) {
    for (const flag of [provider.endpointFlag, provider.modelFlag]) {
      if (flag) {
        assert.ok(hasCode(content, flag), `CI template guide is missing ${flag}`);
      }
    }
  }
});
