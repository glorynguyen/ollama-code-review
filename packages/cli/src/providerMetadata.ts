export interface ProviderMetadata<Id extends string = string> {
  id: Id;
  label: string;
  apiKeyEnv?: string;
  endpointEnv?: string;
  endpointFlag?: string;
  modelEnv?: string;
  modelFlag?: string;
}

export const PROVIDER_METADATA = [
  {
    id: 'ollama',
    label: 'Ollama',
    endpointEnv: 'OCR_OLLAMA_ENDPOINT',
    endpointFlag: '--ollama-endpoint',
  },
  {
    id: 'claude',
    label: 'Claude (Anthropic)',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    apiKeyEnv: 'MISTRAL_API_KEY',
  },
  {
    id: 'glm',
    label: 'GLM',
    apiKeyEnv: 'GLM_API_KEY',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    apiKeyEnv: 'MINIMAX_API_KEY',
  },
  {
    id: 'openai-compatible',
    label: 'OpenAI-compatible',
    apiKeyEnv: 'OCR_OPENAI_COMPATIBLE_API_KEY',
    endpointEnv: 'OCR_OPENAI_COMPATIBLE_ENDPOINT',
    endpointFlag: '--openai-compatible-endpoint',
    modelEnv: 'OCR_OPENAI_COMPATIBLE_MODEL',
    modelFlag: '--openai-compatible-model',
  },
] as const satisfies readonly ProviderMetadata[];

export type Provider = (typeof PROVIDER_METADATA)[number]['id'];

export const PROVIDER_METADATA_LIST: readonly ProviderMetadata<Provider>[] = PROVIDER_METADATA;

export const PROVIDER_ID_LIST = PROVIDER_METADATA_LIST.map(provider => provider.id).join('|');
