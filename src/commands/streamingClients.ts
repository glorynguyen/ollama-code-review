import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import { getOllamaModel } from '../utils';
import { getCredential } from '../credentials';
import { setLastPerformanceMetrics } from './providerMetrics';

/**
 * Stream a review from the Ollama API using NDJSON chunked responses.
 * Each JSON line contains a `response` token and optionally `done` with metrics.
 */
export async function streamOllamaAPI(
	prompt: string,
	model: string,
	endpoint: string,
	temperature: number,
	onChunk: (text: string) => void,
): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		let url: URL;
		try {
			url = new URL(endpoint);
		} catch {
			return reject(new Error(`Invalid Ollama endpoint URL: ${endpoint}`));
		}

		const isHttps = url.protocol === 'https:';
		const lib = isHttps ? https : http;
		const postData = JSON.stringify({ model, prompt, stream: true, options: { temperature } });

		const options = {
			hostname: url.hostname,
			port: url.port ? parseInt(url.port) : (isHttps ? 443 : 80),
			path: url.pathname + url.search,
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'Content-Length': Buffer.byteLength(postData),
			},
		};

		let fullText = '';
		let buffer = '';

		const req = lib.request(options, (res) => {
			res.on('data', (chunk: Buffer) => {
				buffer += chunk.toString();
				const lines = buffer.split('\n');
				buffer = lines.pop() ?? '';

				for (const line of lines) {
					if (!line.trim()) { continue; }
					try {
						const data = JSON.parse(line);
						if (data.response) {
							fullText += data.response;
							onChunk(data.response);
						}
						if (data.done) {
							const evalDuration = data.eval_duration ?? 0;
							const evalCount = data.eval_count ?? 0;
							setLastPerformanceMetrics({
								provider: 'ollama',
								model,
								totalDuration: data.total_duration,
								loadDuration: data.load_duration,
								promptEvalCount: data.prompt_eval_count,
								evalCount: data.eval_count,
								evalDuration: data.eval_duration,
								tokensPerSecond: evalDuration > 0 ? (evalCount / (evalDuration / 1e9)) : undefined,
								totalDurationSeconds: data.total_duration ? data.total_duration / 1e9 : undefined,
							});
						}
					} catch (parseErr) {
						// Log at debug level - common for partial chunks
						console.debug('Ollama stream line parse skipped:', parseErr);
					}
				}
			});

			res.on('end', () => {
				if (buffer.trim()) {
					try {
						const data = JSON.parse(buffer);
						if (data.response) { fullText += data.response; onChunk(data.response); }
					} catch (parseErr) {
						// Log at debug level - common for partial chunks
						console.debug('Stream chunk parse skipped:', parseErr);
					}
				}
				resolve(fullText);
			});

			res.on('error', reject);
		});

		req.on('error', reject);
		req.write(postData);
		req.end();
	});
}

/**
 * Stream a review from the Anthropic Claude API using SSE.
 */
export async function streamClaudeAPI(
	prompt: string,
	config: vscode.WorkspaceConfiguration,
	onChunk: (text: string) => void,
): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('claudeApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('Claude API key is not configured. Please set it in Settings > Ollama Code Review > Claude Api Key');
	}

	return new Promise<string>((resolve, reject) => {
		const postData = JSON.stringify({
			model,
			max_tokens: 8192,
			messages: [{ role: 'user', content: prompt }],
			stream: true,
			temperature,
		});

		const options = {
			hostname: 'api.anthropic.com',
			path: '/v1/messages',
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-api-key': apiKey,
				'anthropic-version': '2023-06-01',
				'Content-Length': Buffer.byteLength(postData),
			},
		};

		let fullText = '';
		let buffer = '';
		let inputTokens = 0;
		let outputTokens = 0;

		const req = https.request(options, (res) => {
			if (res.statusCode && res.statusCode >= 400) {
				let body = '';
				res.on('data', (c: Buffer) => { body += c.toString(); });
				res.on('end', () => {
					try {
						const err = JSON.parse(body);
						reject(new Error(`Claude API Error (${res.statusCode}): ${err?.error?.message ?? body}`));
					} catch {
						reject(new Error(`Claude API Error (${res.statusCode}): ${body}`));
					}
				});
				return;
			}

			res.on('data', (chunk: Buffer) => {
				buffer += chunk.toString();
				const lines = buffer.split('\n');
				buffer = lines.pop() ?? '';

				for (const line of lines) {
					if (!line.startsWith('data: ')) { continue; }
					const jsonStr = line.slice(6).trim();
					if (!jsonStr || jsonStr === '[DONE]') { continue; }
					try {
						const data = JSON.parse(jsonStr);
						if (data.type === 'message_start' && data.message?.usage) {
							inputTokens = data.message.usage.input_tokens ?? 0;
						}
						if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') {
							const text = data.delta.text ?? '';
							if (text) { fullText += text; onChunk(text); }
						}
						if (data.type === 'message_delta' && data.usage) {
							outputTokens = data.usage.output_tokens ?? 0;
						}
					} catch { /* ignore malformed SSE lines */ }
				}
			});

			res.on('end', () => {
				setLastPerformanceMetrics({
					provider: 'claude',
					model,
					claudeInputTokens: inputTokens,
					claudeOutputTokens: outputTokens,
					promptEvalCount: inputTokens,
					evalCount: outputTokens,
				});
				resolve(fullText);
			});

			res.on('error', reject);
		});

		req.on('error', reject);
		req.write(postData);
		req.end();
	});
}

/**
 * Stream a review from any OpenAI-compatible endpoint using SSE.
 */
export async function streamOpenAICompatibleAPI(
	prompt: string,
	config: vscode.WorkspaceConfiguration,
	onChunk: (text: string) => void,
): Promise<string> {
	const endpoint = config.get<string>('openaiCompatible.endpoint', 'http://localhost:1234/v1');
	const apiKey = await getCredential('openaiCompatible.apiKey', config);
	const model = config.get<string>('openaiCompatible.model', '');
	const temperature = config.get<number>('temperature', 0);

	if (!model) {
		throw new Error(
			'OpenAI-compatible model is not configured.\n' +
			'Please set it in Settings > Ollama Code Review > OpenAI Compatible > Model'
		);
	}

	let url: URL;
	try {
		url = new URL(`${endpoint.replace(/\/$/, '')}/chat/completions`);
	} catch {
		throw new Error(`Invalid OpenAI-compatible endpoint: ${endpoint}`);
	}

	return new Promise<string>((resolve, reject) => {
		const postData = JSON.stringify({
			model,
			messages: [
				{ role: 'system', content: 'You are an expert software engineer and code reviewer.' },
				{ role: 'user', content: prompt },
			],
			stream: true,
			temperature,
			max_tokens: 8192,
		});

		const headers: Record<string, string | number> = {
			'Content-Type': 'application/json',
			'Content-Length': Buffer.byteLength(postData),
		};
		if (apiKey) { headers['Authorization'] = `Bearer ${apiKey}`; }

		const isHttps = url.protocol === 'https:';
		const lib = isHttps ? https : http;
		const options = {
			hostname: url.hostname,
			port: url.port ? parseInt(url.port) : (isHttps ? 443 : 80),
			path: url.pathname + url.search,
			method: 'POST',
			headers,
		};

		let fullText = '';
		let buffer = '';

		const req = lib.request(options, (res) => {
			res.on('data', (chunk: Buffer) => {
				buffer += chunk.toString();
				const lines = buffer.split('\n');
				buffer = lines.pop() ?? '';

				for (const line of lines) {
					if (!line.startsWith('data: ')) { continue; }
					const jsonStr = line.slice(6).trim();
					if (!jsonStr || jsonStr === '[DONE]') { continue; }
					try {
						const data = JSON.parse(jsonStr);
						const delta = data.choices?.[0]?.delta?.content;
						if (delta) { fullText += delta; onChunk(delta); }
					} catch { /* ignore malformed SSE lines */ }
				}
			});

			res.on('end', () => {
				setLastPerformanceMetrics({
					provider: 'openai-compatible',
					model,
				});
				resolve(fullText);
			});

			res.on('error', reject);
		});

		req.on('error', (err) => {
			if ((err as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
				reject(new Error(
					`Could not connect to OpenAI-compatible endpoint at ${endpoint}.\n` +
					'Make sure your server (LM Studio, vLLM, LocalAI, etc.) is running.'
				));
			} else {
				reject(err);
			}
		});
		req.write(postData);
		req.end();
	});
}
