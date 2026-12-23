import * as vscode from 'vscode';
import type { PerformanceMetrics } from './providerMetrics';

export {
  getLastPerformanceMetrics,
  clearPerformanceMetrics,
  setLastPerformanceMetrics,
  type PerformanceMetrics,
} from './providerMetrics';
export {
  isClaudeModel,
  isGlmModel,
  isHuggingFaceModel,
  isGeminiModel,
  isMistralModel,
  isMiniMaxModel,
  isOpenAICompatibleModel,
  isV0Model,
} from './providerModelUtils';
export {
  callClaudeAPI,
  callGlmAPI,
  callHuggingFaceAPI,
  callGeminiAPI,
  callMistralAPI,
  callMiniMaxAPI,
  callOpenAICompatibleAPI,
  callV0API,
} from './cloudProviderClients';
export {
  chatWithClaude,
  chatWithOpenAICompatible,
  chatWithOllama,
} from './chatClients';
export {
  streamOllamaAPI,
  streamClaudeAPI,
  streamOpenAICompatibleAPI,
} from './streamingClients';

export async function checkActiveModels(config: vscode.WorkspaceConfiguration): Promise<PerformanceMetrics['activeModel'] | undefined> {
	const endpoint = config.get<string>('endpoint', 'http://localhost:11434/api/generate');
	const baseUrl = endpoint.replace(/\/api\/generate\/?$/, '').replace(/\/$/, '');
	const psUrl = `${baseUrl}/api/ps`;

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 3000);

		const response = await fetch(psUrl, { signal: controller.signal });
		clearTimeout(timeout);

		if (!response.ok) {
			return undefined;
		}

		const data = await response.json() as {
			models?: Array<{
				name: string;
				model: string;
				size: number;
				digest: string;
				details?: {
					parent_model?: string;
					format?: string;
					family?: string;
					families?: string[];
					parameter_size?: string;
					quantization_level?: string;
				};
				expires_at: string;
				size_vram: number;
			}>;
		};

		if (data.models && data.models.length > 0) {
			const activeModel = data.models[0];
			return {
				name: activeModel.name,
				sizeVram: activeModel.size_vram,
				sizeTotal: activeModel.size,
				expiresAt: activeModel.expires_at
			};
		}

		return undefined;
	} catch {
		// Ollama not running or /api/ps not available
		return undefined;
	}
}
