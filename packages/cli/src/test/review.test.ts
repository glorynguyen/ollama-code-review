import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import axios from 'axios';
import { buildConfig, type CliConfig } from '../config';
import { callAIProvider } from '../review';

interface RecordedRequest {
  url: string;
  body: any;
  options: any;
}

async function captureProviderResponse(
  responseData: unknown,
  run: () => Promise<string>,
): Promise<RecordedRequest & { result: string }> {
  const originalPost = axios.post;
  let request: RecordedRequest | undefined;
  axios.post = (async (url: string, body?: any, options?: any) => {
    request = { url, body, options };
    return { data: responseData };
  }) as any;
  try {
    const result = await run();
    if (!request) {
      throw new Error('Expected axios.post to be called');
    }
    return { ...request, result };
  } finally {
    axios.post = originalPost;
  }
}

function chatResponse(text: string): unknown {
  return { choices: [{ message: { content: text } }] };
}

test('ollama provider posts to the configured endpoint', async () => {
  const config = buildConfig({
    provider: 'ollama',
    model: 'ollama-test-model',
    ollamaEndpoint: 'http://ollama.test/api/generate',
    temperature: 0.25,
  });
  const { url, body, result } = await captureProviderResponse(
    { response: 'ollama review' },
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'ollama review');
  assert.equal(url, 'http://ollama.test/api/generate');
  assert.deepEqual(body, {
    model: 'ollama-test-model',
    prompt: 'review prompt',
    temperature: 0.25,
    stream: false,
  });
});

test('claude provider sends Anthropic credentials and parses content', async () => {
  const config = buildConfig({
    provider: 'claude',
    model: 'claude-test-model',
    claudeApiKey: 'test-claude-key',
  });
  const { url, body, options, result } = await captureProviderResponse(
    { content: [{ text: 'claude review' }] },
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'claude review');
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(options.headers['x-api-key'], 'test-claude-key');
  assert.equal(options.headers['anthropic-version'], '2023-06-01');
  assert.equal(body.model, 'claude-test-model');
  assert.equal(body.max_tokens, 4096);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'review prompt' }]);
});

test('gemini provider sends API key and parses candidate content', async () => {
  const config = buildConfig({
    provider: 'gemini',
    model: 'gemini-test-model',
    geminiApiKey: 'test-gemini-key',
  });
  const { url, body, result } = await captureProviderResponse(
    { candidates: [{ content: { parts: [{ text: 'gemini review' }] } }] },
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'gemini review');
  assert.equal(
    url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent?key=test-gemini-key',
  );
  assert.deepEqual(body, { contents: [{ parts: [{ text: 'review prompt' }] }] });
});

test('mistral provider sends bearer credentials and parses choices', async () => {
  const config = buildConfig({
    provider: 'mistral',
    model: 'mistral-test-model',
    mistralApiKey: 'test-mistral-key',
  });
  const { url, body, options, result } = await captureProviderResponse(
    chatResponse('mistral review'),
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'mistral review');
  assert.equal(url, 'https://api.mistral.ai/v1/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer test-mistral-key');
  assert.equal(body.model, 'mistral-test-model');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'review prompt' }]);
});

test('glm provider sends bearer credentials and parses choices', async () => {
  const config = buildConfig({
    provider: 'glm',
    model: 'glm-test-model',
    glmApiKey: 'test-glm-key',
  });
  const { url, body, options, result } = await captureProviderResponse(
    chatResponse('glm review'),
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'glm review');
  assert.equal(url, 'https://api.z.ai/api/paas/v4/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer test-glm-key');
  assert.equal(body.model, 'glm-test-model');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'review prompt' }]);
});

test('minimax provider sends bearer credentials and parses choices', async () => {
  const config = buildConfig({
    provider: 'minimax',
    model: 'minimax-test-model',
    minimaxApiKey: 'test-minimax-key',
  });
  const { url, body, options, result } = await captureProviderResponse(
    chatResponse('minimax review'),
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'minimax review');
  assert.equal(url, 'https://api.minimax.io/v1/text/chatcompletion_v2');
  assert.equal(options.headers.Authorization, 'Bearer test-minimax-key');
  assert.equal(body.model, 'minimax-test-model');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'review prompt' }]);
});

test('openai-compatible provider uses endpoint, model, and optional credentials', async () => {
  const config = buildConfig({
    provider: 'openai-compatible',
    openaiCompatibleEndpoint: 'http://openai.test/v1/',
    openaiCompatibleApiKey: 'test-openai-key',
    openaiCompatibleModel: 'openai-test-model',
  });
  const { url, body, options, result } = await captureProviderResponse(
    chatResponse('openai review'),
    () => callAIProvider('review prompt', config),
  );
  assert.equal(result, 'openai review');
  assert.equal(url, 'http://openai.test/v1/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer test-openai-key');
  assert.equal(body.model, 'openai-test-model');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'review prompt' }]);
});

test('openai-compatible provider omits authorization without an API key', async () => {
  const config = buildConfig({
    provider: 'openai-compatible',
    openaiCompatibleEndpoint: 'http://openai.test/v1',
    openaiCompatibleApiKey: '',
    openaiCompatibleModel: 'openai-test-model',
  });
  const { options } = await captureProviderResponse(
    chatResponse('openai review'),
    () => callAIProvider('review prompt', config),
  );
  assert.equal('Authorization' in options.headers, false);
});

test('cloud providers reject missing credentials before making HTTP requests', async () => {
  const cases = [
    { provider: 'claude', variable: 'ANTHROPIC_API_KEY' },
    { provider: 'gemini', variable: 'GEMINI_API_KEY' },
    { provider: 'mistral', variable: 'MISTRAL_API_KEY' },
    { provider: 'glm', variable: 'GLM_API_KEY' },
    { provider: 'minimax', variable: 'MINIMAX_API_KEY' },
  ] as const;
  const noCredentials = {
    claudeApiKey: '',
    geminiApiKey: '',
    mistralApiKey: '',
    glmApiKey: '',
    minimaxApiKey: '',
  };
  for (const { provider, variable } of cases) {
    const config: CliConfig = buildConfig({ provider, ...noCredentials });
    const originalPost = axios.post;
    let called = false;
    axios.post = (async () => {
      called = true;
      throw new Error('Unexpected HTTP request');
    }) as any;
    try {
      await assert.rejects(callAIProvider('review prompt', config), new RegExp(variable));
      assert.equal(called, false);
    } finally {
      axios.post = originalPost;
    }
  }
});
