import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { buildConfig } from '../config';

const providerEnvironmentKeys = [
  'OCR_PROVIDER',
  'OCR_MODEL',
  'OCR_OLLAMA_ENDPOINT',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'MISTRAL_API_KEY',
  'GLM_API_KEY',
  'MINIMAX_API_KEY',
  'OCR_OPENAI_COMPATIBLE_ENDPOINT',
  'OCR_OPENAI_COMPATIBLE_API_KEY',
  'OCR_OPENAI_COMPATIBLE_MODEL',
] as const;

function withProviderEnvironment(run: () => void): void {
  const previous = providerEnvironmentKeys.map(key => [key, process.env[key]] as const);
  try {
    process.env.OCR_PROVIDER = 'gemini';
    process.env.OCR_MODEL = 'env-model';
    process.env.OCR_OLLAMA_ENDPOINT = 'http://env-ollama.test/api/generate';
    process.env.ANTHROPIC_API_KEY = 'env-claude-key';
    process.env.GEMINI_API_KEY = 'env-gemini-key';
    process.env.MISTRAL_API_KEY = 'env-mistral-key';
    process.env.GLM_API_KEY = 'env-glm-key';
    process.env.MINIMAX_API_KEY = 'env-minimax-key';
    process.env.OCR_OPENAI_COMPATIBLE_ENDPOINT = 'http://env-openai.test/v1';
    process.env.OCR_OPENAI_COMPATIBLE_API_KEY = 'env-openai-key';
    process.env.OCR_OPENAI_COMPATIBLE_MODEL = 'env-openai-model';
    run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

test('buildConfig reads provider credentials and endpoints from environment', () => {
  withProviderEnvironment(() => {
    const config = buildConfig({});
    assert.equal(config.provider, 'gemini');
    assert.equal(config.model, 'env-model');
    assert.equal(config.ollamaEndpoint, 'http://env-ollama.test/api/generate');
    assert.equal(config.claudeApiKey, 'env-claude-key');
    assert.equal(config.geminiApiKey, 'env-gemini-key');
    assert.equal(config.mistralApiKey, 'env-mistral-key');
    assert.equal(config.glmApiKey, 'env-glm-key');
    assert.equal(config.minimaxApiKey, 'env-minimax-key');
    assert.equal(config.openaiCompatibleEndpoint, 'http://env-openai.test/v1');
    assert.equal(config.openaiCompatibleApiKey, 'env-openai-key');
    assert.equal(config.openaiCompatibleModel, 'env-openai-model');
  });
});

test('buildConfig prefers explicit provider settings over environment', () => {
  withProviderEnvironment(() => {
    const config = buildConfig({
      provider: 'claude',
      model: 'arg-model',
      ollamaEndpoint: 'http://arg-ollama.test/api/generate',
      claudeApiKey: 'arg-claude-key',
      geminiApiKey: 'arg-gemini-key',
      mistralApiKey: 'arg-mistral-key',
      glmApiKey: 'arg-glm-key',
      minimaxApiKey: 'arg-minimax-key',
      openaiCompatibleEndpoint: 'http://arg-openai.test/v1',
      openaiCompatibleApiKey: 'arg-openai-key',
      openaiCompatibleModel: 'arg-openai-model',
    });
    assert.equal(config.provider, 'claude');
    assert.equal(config.model, 'arg-model');
    assert.equal(config.ollamaEndpoint, 'http://arg-ollama.test/api/generate');
    assert.equal(config.claudeApiKey, 'arg-claude-key');
    assert.equal(config.geminiApiKey, 'arg-gemini-key');
    assert.equal(config.mistralApiKey, 'arg-mistral-key');
    assert.equal(config.glmApiKey, 'arg-glm-key');
    assert.equal(config.minimaxApiKey, 'arg-minimax-key');
    assert.equal(config.openaiCompatibleEndpoint, 'http://arg-openai.test/v1');
    assert.equal(config.openaiCompatibleApiKey, 'arg-openai-key');
    assert.equal(config.openaiCompatibleModel, 'arg-openai-model');
  });
});
