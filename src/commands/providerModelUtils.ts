/**
 * Check if the model is a Claude model
 */
export function isClaudeModel(model: string): boolean {
	return model.startsWith('claude-');
}

/**
 * Check if the model is a GLM model (Z.AI/BigModel API)
 */
export function isGlmModel(model: string): boolean {
	return model.startsWith('glm-') && !model.endsWith(':cloud');
}

/**
 * Check if the model is a Hugging Face model
 */
export function isHuggingFaceModel(model: string): boolean {
	return model === 'huggingface';
}

/**
 * Check if the model is a Gemini model
 */
export function isGeminiModel(model: string): boolean {
	return model.startsWith('gemini-');
}

/**
 * Check if the model is a Mistral model
 */
export function isMistralModel(model: string): boolean {
	return model.startsWith('mistral-') || model.startsWith('codestral-');
}

/**
 * Check if the model is a MiniMax model
 */
export function isMiniMaxModel(model: string): boolean {
	return model.toLocaleLowerCase().startsWith('minimax-') && !model.endsWith(':cloud');;
}

/**
 * Check if the model is an OpenAI-compatible model (LM Studio, vLLM, LocalAI, Groq, OpenRouter, etc.)
 */
export function isOpenAICompatibleModel(model: string): boolean {
	return model === 'openai-compatible';
}

export function isV0Model(model: string): boolean {
	return model.startsWith('v0-');
}

/**
 * Get the actual GLM model name from the configured model
 * Strips the :cloud suffix if present
 */
export function getGlmModelName(model: string): string {
	return model.replace(':cloud', '');
}
