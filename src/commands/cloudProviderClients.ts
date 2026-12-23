import * as vscode from 'vscode';
import axios from 'axios';
import { getOllamaModel } from '../utils';
import { outputChannel } from './index';
import { getCredential } from '../credentials';
import { setLastPerformanceMetrics } from './providerMetrics';
import { getGlmModelName } from './providerModelUtils';

const CLAUDE_API_ENDPOINT = 'https://api.anthropic.com/v1/messages';

const GLM_API_ENDPOINT = 'https://api.z.ai/api/paas/v4/chat/completions';

const HF_API_ENDPOINT = 'https://router.huggingface.co/v1/chat/completions';

const GEMINI_API_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const MISTRAL_API_ENDPOINT = 'https://api.mistral.ai/v1/chat/completions';

const MINIMAX_API_ENDPOINT = 'https://api.minimax.io/v1/text/chatcompletion_v2';

/**
 * Call Claude API for generating responses
 */
export async function callClaudeAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('claudeApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('Claude API key is not configured. Please set it in Settings > Ollama Code Review > Claude Api Key');
	}

	const response = await axios.post(
		CLAUDE_API_ENDPOINT,
		{
			model: model,
			max_tokens: 8192,
			messages: [
				{
					role: 'user',
					content: prompt
				}
			],
			temperature: temperature
		},
		{
			headers: {
				'Content-Type': 'application/json',
				'x-api-key': apiKey,
				'anthropic-version': '2023-06-01'
			}
		}
	);

	// Capture metrics from Claude's response
	if (captureMetrics && response.data.usage) {
		setLastPerformanceMetrics({
			provider: 'claude',
			model: model,
			claudeInputTokens: response.data.usage.input_tokens,
			claudeOutputTokens: response.data.usage.output_tokens,
			promptEvalCount: response.data.usage.input_tokens,
			evalCount: response.data.usage.output_tokens
		});
	}

	// Extract text from Claude's response format
	const content = response.data.content;
	if (Array.isArray(content) && content.length > 0) {
		return content.map((block: { type: string; text: string }) =>
			block.type === 'text' ? block.text : ''
		).join('').trim();
	}

	return '';
}

/**
 * Call GLM API (Z.AI/BigModel) for generating responses
 */
export async function callGlmAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('glmApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('GLM API key is not configured. Please set it in Settings > Ollama Code Review > Glm Api Key');
	}

	const glmModel = getGlmModelName(model);

	const response = await axios.post(
		GLM_API_ENDPOINT,
		{
			model: glmModel,
			messages: [
				{
					role: 'system',
					content: 'You are an expert software engineer and code reviewer.'
				},
				{
					role: 'user',
					content: prompt
				}
			],
			temperature: temperature,
			max_tokens: 8192
		},
		{
			headers: {
				'Authorization': `Bearer ${apiKey}`,
				'Content-Type': 'application/json',
				'Accept-Language': 'en-US,en'
			}
		}
	);

	// Capture metrics from GLM's response
	if (captureMetrics && response.data.usage) {
		setLastPerformanceMetrics({
			provider: 'glm',
			model: glmModel,
			promptEvalCount: response.data.usage.prompt_tokens,
			evalCount: response.data.usage.completion_tokens
		});
	}

	// Extract text from GLM's OpenAI-compatible response format
	const choices = response.data.choices;
	if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
		return choices[0].message.content?.trim() || '';
	}

	return '';
}

/**
 * Call Hugging Face Inference API for generating responses
 * Uses the new router.huggingface.co OpenAI-compatible endpoint
 * Returns both the response content and performance metrics
 */
export async function callHuggingFaceAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const apiKey = await getCredential('hfApiKey', config);
	const hfModel = config.get<string>('hfModel', 'Qwen/Qwen2.5-Coder-7B-Instruct');
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('Hugging Face API key is not configured. Please set it in Settings > Ollama Code Review > Hf Api Key');
	}

	if (!hfModel) {
		throw new Error('Hugging Face model is not configured. Please set it in Settings > Ollama Code Review > Hf Model');
	}

	try {
		const response = await axios.post(
			HF_API_ENDPOINT,
			{
				model: hfModel,
				messages: [
					{
						role: 'system',
						content: 'You are an expert software engineer and code reviewer.'
					},
					{
						role: 'user',
						content: prompt
					}
				],
				temperature: temperature,
				max_tokens: 4096
			},
			{
				headers: {
					'Authorization': `Bearer ${apiKey}`,
					'Content-Type': 'application/json'
				},
				timeout: 120000 // 2 minute timeout for model loading
			}
		);

		// Capture rate-limit metrics from headers if requested
		if (captureMetrics) {
			const rateLimitRemaining = response.headers['x-ratelimit-remaining'];
			const rateLimitReset = response.headers['x-ratelimit-reset'];
			const usage = response.data.usage;

			setLastPerformanceMetrics({
				provider: 'huggingface',
				model: hfModel,
				hfRateLimitRemaining: rateLimitRemaining ? parseInt(rateLimitRemaining, 10) : undefined,
				hfRateLimitReset: rateLimitReset ? parseInt(rateLimitReset, 10) : undefined,
				promptEvalCount: usage?.prompt_tokens,
				evalCount: usage?.completion_tokens
			});
		}

		// Extract text from OpenAI-compatible response format
		const choices = response.data.choices;
		if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
			return choices[0].message.content?.trim() || '';
		}

		return '';
	} catch (error) {
		if (axios.isAxiosError(error)) {
			const status = error.response?.status;
			const errorData = error.response?.data;
			const headers = error.response?.headers;

			// Log full error details to output channel for debugging
			console.log('[HuggingFace API Error]', {
				status,
				statusText: error.response?.statusText,
				headers: headers,
				data: errorData,
				message: error.message
			});

			// Handle model loading (503) - wait and retry
			if (status === 503 && errorData?.estimated_time) {
				const waitTime = Math.min(errorData.estimated_time * 1000, 60000);
				vscode.window.showInformationMessage(`Model is loading, please wait ${Math.ceil(waitTime / 1000)}s...`);
				await new Promise(resolve => setTimeout(resolve, waitTime));
				return callHuggingFaceAPI(prompt, config, captureMetrics); // Retry
			}

			// Provide helpful error messages
			if (status === 404) {
				throw new Error(
					`Model "${hfModel}" not found on Hugging Face.\n` +
					`Make sure the model name is correct (case-sensitive).\n` +
					`Try: Qwen/Qwen2.5-Coder-7B-Instruct`
				);
			}

			if (status === 401 || status === 403) {
				// Log full response for auth errors
				console.log('[HuggingFace Auth Error] Full response:', JSON.stringify(errorData, null, 2));
				throw new Error(
					`Hugging Face authentication failed (${status}).\n` +
					`Response: ${JSON.stringify(errorData)}\n` +
					`Please check your API token in Settings > Ollama Code Review > Hf Api Key`
				);
			}

			// Re-throw with more context
			const errorMessage = errorData?.error?.message || errorData?.error || errorData?.message || error.message;
			throw new Error(`Hugging Face API Error (${status}): ${errorMessage}\nFull response: ${JSON.stringify(errorData)}`);
		}
		throw error;
	}
}

/**
 * Call Gemini API (Google AI Studio) for generating responses
 */
export async function callGeminiAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('geminiApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('Gemini API key is not configured. Please set it in Settings > Ollama Code Review > Gemini Api Key');
	}

	const endpoint = `${GEMINI_API_ENDPOINT}/${model}:generateContent?key=${apiKey}`;

	try {
		const response = await axios.post(
			endpoint,
			{
				contents: [
					{
						role: 'user',
						parts: [
							{
								text: prompt
							}
						]
					}
				],
				generationConfig: {
					temperature: temperature,
					topK: 40,
					topP: 0.95,
					maxOutputTokens: 8192,
					responseMimeType: 'text/plain'
				},
				systemInstruction: {
					parts: [
						{
							text: 'You are an expert software engineer and code reviewer.'
						}
					]
				}
			},
			{
				headers: {
					'Content-Type': 'application/json'
				},
				timeout: 120000 // 2 minute timeout
			}
		);

		// Capture metrics from Gemini's response
		if (captureMetrics && response.data.usageMetadata) {
			setLastPerformanceMetrics({
				provider: 'gemini',
				model: model,
				geminiInputTokens: response.data.usageMetadata.promptTokenCount,
				geminiOutputTokens: response.data.usageMetadata.candidatesTokenCount,
				promptEvalCount: response.data.usageMetadata.promptTokenCount,
				evalCount: response.data.usageMetadata.candidatesTokenCount
			});
		}

		// Extract text from Gemini's response format
		const candidates = response.data.candidates;
		if (Array.isArray(candidates) && candidates.length > 0 && candidates[0].content?.parts) {
			return candidates[0].content.parts
				.map((part: { text?: string }) => part.text || '')
				.join('')
				.trim();
		}

		return '';
	} catch (error) {
		if (axios.isAxiosError(error)) {
			const status = error.response?.status;
			const errorData = error.response?.data;

			if (status === 400) {
				const errorMessage = errorData?.error?.message || 'Invalid request';
				throw new Error(`Gemini API Error: ${errorMessage}`);
			}

			if (status === 401 || status === 403) {
				throw new Error(
					`Gemini authentication failed.\n` +
					`Please check your API key in Settings > Ollama Code Review > Gemini Api Key`
				);
			}

			if (status === 429) {
				throw new Error(
					`Gemini rate limit exceeded.\n` +
					`Free tier allows 15 RPM for Flash, 5 RPM for Pro. Please wait and try again.`
				);
			}

			if (status === 503) {
				throw new Error(
					`Gemini service temporarily unavailable. Please try again in a moment.`
				);
			}

			const errorMessage = errorData?.error?.message || error.message;
			throw new Error(`Gemini API Error (${status}): ${errorMessage}`);
		}
		throw error;
	}
}

/**
 * Call Mistral API for generating responses
 */
export async function callMistralAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('mistralApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('Mistral API key is not configured. Please set it in Settings > Ollama Code Review > Mistral Api Key');
	}

	try {
		const response = await axios.post(
			MISTRAL_API_ENDPOINT,
			{
				model: model,
				messages: [
					{
						role: 'system',
						content: 'You are an expert software engineer and code reviewer.'
					},
					{
						role: 'user',
						content: prompt
					}
				],
				temperature: temperature,
				max_tokens: 8192
			},
			{
				headers: {
					'Authorization': `Bearer ${apiKey}`,
					'Content-Type': 'application/json'
				},
				timeout: 120000 // 2 minute timeout
			}
		);

		// Capture metrics from Mistral's response
		if (captureMetrics && response.data.usage) {
			setLastPerformanceMetrics({
				provider: 'mistral',
				model: model,
				mistralInputTokens: response.data.usage.prompt_tokens,
				mistralOutputTokens: response.data.usage.completion_tokens,
				promptEvalCount: response.data.usage.prompt_tokens,
				evalCount: response.data.usage.completion_tokens
			});
		}

		// Extract text from Mistral's OpenAI-compatible response format
		const choices = response.data.choices;
		if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
			return choices[0].message.content?.trim() || '';
		}

		return '';
	} catch (error) {
		if (axios.isAxiosError(error)) {
			const status = error.response?.status;
			const errorData = error.response?.data;

			if (status === 401) {
				throw new Error(
					`Mistral authentication failed.\n` +
					`Please check your API key in Settings > Ollama Code Review > Mistral Api Key`
				);
			}

			if (status === 429) {
				throw new Error(
					`Mistral rate limit exceeded. Please wait and try again.`
				);
			}

			if (status === 503) {
				throw new Error(
					`Mistral service temporarily unavailable. Please try again in a moment.`
				);
			}

			const errorMessage = errorData?.error?.message || errorData?.message || error.message;
			throw new Error(`Mistral API Error (${status}): ${errorMessage}`);
		}
		throw error;
	}
}

/**
 * Call MiniMax API for generating responses
 */
export async function callMiniMaxAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('minimaxApiKey', config);
	const temperature = config.get<number>('temperature', 0);

	if (!apiKey) {
		throw new Error('MiniMax API key is not configured. Please set it in Settings > Ollama Code Review > Minimax Api Key');
	}

	// Use the model name as-is for the MiniMax API (e.g., "MiniMax-M2.5")
	const minimaxModel = model;

	try {
		const response = await axios.post(
			MINIMAX_API_ENDPOINT,
			{
				model: minimaxModel,
				messages: [
					{
						role: 'system',
						content: 'You are an expert software engineer and code reviewer.'
					},
					{
						role: 'user',
						content: prompt
					}
				],
				temperature: temperature,
				max_tokens: 8192
			},
			{
				headers: {
					'Authorization': `Bearer ${apiKey}`,
					'Content-Type': 'application/json'
				},
				timeout: 120000 // 2 minute timeout
			}
		);

		// Capture metrics from MiniMax's response
		if (captureMetrics && response.data.usage) {
			setLastPerformanceMetrics({
				provider: 'minimax',
				model: model,
				minimaxInputTokens: response.data.usage.prompt_tokens,
				minimaxOutputTokens: response.data.usage.completion_tokens,
				promptEvalCount: response.data.usage.prompt_tokens,
				evalCount: response.data.usage.completion_tokens
			});
		}

		// Extract text from MiniMax's OpenAI-compatible response format
		const choices = response.data.choices;
		if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
			return choices[0].message.content?.trim() || '';
		}

		return '';
	} catch (error) {
		if (axios.isAxiosError(error)) {
			const status = error.response?.status;
			const errorData = error.response?.data;

			if (status === 401) {
				throw new Error(
					`MiniMax authentication failed.\n` +
					`Please check your API key in Settings > Ollama Code Review > Minimax Api Key`
				);
			}

			if (status === 429) {
				throw new Error(
					`MiniMax rate limit exceeded. Please wait and try again.`
				);
			}

			if (status === 503) {
				throw new Error(
					`MiniMax service temporarily unavailable. Please try again in a moment.`
				);
			}

			const errorMessage = errorData?.error?.message || errorData?.message || error.message;
			throw new Error(`MiniMax API Error (${status}): ${errorMessage}`);
		}
		throw error;
	}
}

/**
 * Call any OpenAI-compatible API endpoint (LM Studio, vLLM, LocalAI, Groq, OpenRouter, etc.)
 */
export async function callOpenAICompatibleAPI(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const endpoint = config.get<string>('openaiCompatible.endpoint', 'http://localhost:1234/v1');
	const apiKey = await getCredential('openaiCompatible.apiKey', config);
	const model = config.get<string>('openaiCompatible.model', '');
	const temperature = config.get<number>('temperature', 0);

	if (!model) {
		throw new Error(
			'OpenAI-compatible model is not configured.\n' +
			'Please set it in Settings > Ollama Code Review > OpenAI Compatible > Model\n' +
			'Example: lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF'
		);
	}

	const url = `${endpoint.replace(/\/$/, '')}/chat/completions`;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json'
	};

	if (apiKey) {
		headers['Authorization'] = `Bearer ${apiKey}`;
	}

	try {
		const response = await axios.post(
			url,
			{
				model: model,
				messages: [
					{
						role: 'system',
						content: 'You are an expert software engineer and code reviewer.'
					},
					{
						role: 'user',
						content: prompt
					}
				],
				temperature: temperature,
				max_tokens: 8192
			},
			{
				headers,
				timeout: 120000 // 2 minute timeout
			}
		);

		// Capture metrics from OpenAI-compatible response (standard usage field)
		if (captureMetrics && response.data.usage) {
			setLastPerformanceMetrics({
				provider: 'openai-compatible',
				model: model,
				openaiCompatibleInputTokens: response.data.usage.prompt_tokens,
				openaiCompatibleOutputTokens: response.data.usage.completion_tokens,
				promptEvalCount: response.data.usage.prompt_tokens,
				evalCount: response.data.usage.completion_tokens
			});
		}

		// Extract text from OpenAI-compatible response format
		const choices = response.data.choices;
		if (Array.isArray(choices) && choices.length > 0 && choices[0].message) {
			return choices[0].message.content?.trim() || '';
		}

		return '';
	} catch (error) {
		if (axios.isAxiosError(error)) {
			const status = error.response?.status;
			const errorData = error.response?.data;

			if (status === 401) {
				throw new Error(
					`OpenAI-compatible API authentication failed.\n` +
					`Please check your API key in Settings > Ollama Code Review > OpenAI Compatible > Api Key`
				);
			}

			if (status === 404) {
				throw new Error(
					`Model "${model}" not found on the OpenAI-compatible endpoint.\n` +
					`Check the model name in Settings > Ollama Code Review > OpenAI Compatible > Model`
				);
			}

			if (status === 429) {
				throw new Error(`OpenAI-compatible API rate limit exceeded. Please wait and try again.`);
			}

			if (!status || status === 503 || error.code === 'ECONNREFUSED') {
				throw new Error(
					`Could not connect to OpenAI-compatible endpoint at ${endpoint}.\n` +
					`Make sure your server (LM Studio, vLLM, LocalAI, etc.) is running.\n` +
					`Check the endpoint in Settings > Ollama Code Review > OpenAI Compatible > Endpoint`
				);
			}

			const errorMessage = errorData?.error?.message || errorData?.message || error.message;
			throw new Error(`OpenAI-compatible API Error (${status}): ${errorMessage}`);
		}
		throw error;
	}
}

// ---------------------------------------------------------------------------
// v0 provider
// ---------------------------------------------------------------------------

export async function callV0API(prompt: string, config: vscode.WorkspaceConfiguration, captureMetrics = false): Promise<string> {
	const model = getOllamaModel(config);
	const apiKey = await getCredential('v0ApiKey', config);

	if (!apiKey) {
		throw new Error('v0 API key is not configured. Please set it in Settings > Ollama Code Review > V0 Api Key');
	}

	const { createClient } = await import('v0-sdk');
	const client = createClient({ apiKey });

	const modelId = model as 'v0-auto' | 'v0-mini' | 'v0-pro' | 'v0-max' | 'v0-max-fast';

	const startTime = Date.now();
	const response = await client.chats.create({
		message: prompt,
		system: 'You are an expert software engineer and code reviewer. Provide detailed, actionable code review feedback. Do not generate UI components.',
		modelConfiguration: { modelId },
		responseMode: 'sync',
		chatPrivacy: 'private'
	});

	const durationMs = Date.now() - startTime;
	const chatDetail = response as {
		id: string;
		projectId?: string;
		text?: string;
		messages?: Array<{ role: string; content: string }>
	};

	if (captureMetrics) {
		setLastPerformanceMetrics({
			provider: 'v0',
			model: model,
			totalDurationSeconds: durationMs / 1000,
		});
	}

	// Extract the text response
	let result = '';
	if (chatDetail.text) {
		result = chatDetail.text.trim();
	} else {
		// Fallback: last assistant message content
		const assistantMessages = chatDetail.messages?.filter((m: { role: string }) => m.role === 'assistant');
		if (assistantMessages && assistantMessages.length > 0) {
			result = assistantMessages[assistantMessages.length - 1].content?.trim() || '';
		}
	}

	// Always attempt to delete the transient chat and project to keep the user's v0 dashboard clean
	try {
		if (chatDetail.id) {
			await client.chats.delete({ chatId: chatDetail.id });
		}

		// If a project (folder) was automatically created, delete it as well
		if (chatDetail.projectId) {
			await client.projects.delete({ projectId: chatDetail.projectId });
			outputChannel?.appendLine(`Deleted projectId: ${chatDetail.projectId}`);
		}
	} catch (err) {
		outputChannel?.appendLine(`Failed to clean up v0 resources: ${err instanceof Error ? err.message : String(err)}`);
	}

	return result;
}
