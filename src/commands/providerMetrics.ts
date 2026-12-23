export interface PerformanceMetrics {
	totalDuration?: number;
	loadDuration?: number;
	promptEvalCount?: number;
	evalCount?: number;
	evalDuration?: number;
	hfRateLimitRemaining?: number;
	hfRateLimitReset?: number;
	claudeInputTokens?: number;
	claudeOutputTokens?: number;
	geminiInputTokens?: number;
	geminiOutputTokens?: number;
	mistralInputTokens?: number;
	mistralOutputTokens?: number;
	minimaxInputTokens?: number;
	minimaxOutputTokens?: number;
	openaiCompatibleInputTokens?: number;
	openaiCompatibleOutputTokens?: number;
	tokensPerSecond?: number;
	totalDurationSeconds?: number;
	model?: string;
	provider?: 'ollama' | 'claude' | 'glm' | 'huggingface' | 'gemini' | 'mistral' | 'minimax' | 'openai-compatible' | 'v0';
	activeModel?: {
		name: string;
		sizeVram?: number;
		sizeTotal?: number;
		expiresAt?: string;
	};
	activeProfile?: string;
	cached?: boolean;
	cacheCreatedAt?: string;
	cacheHitCount?: number;
}

let lastPerformanceMetrics: PerformanceMetrics | null = null;

export function getLastPerformanceMetrics(): PerformanceMetrics | null {
	return lastPerformanceMetrics;
}

export function clearPerformanceMetrics(): void {
	lastPerformanceMetrics = null;
}

export function setLastPerformanceMetrics(metrics: PerformanceMetrics): void {
	lastPerformanceMetrics = metrics;
}
