import * as vscode from 'vscode';
import axios from 'axios';

export function createErrorHandler(outputChannel: vscode.OutputChannel) {
	function handleError(error: unknown, contextMessage: string) {
		let errorMessage = `${contextMessage}\n`;
		if (error && typeof error === 'object' && 'stderr' in error && (error as any).stderr) {
			errorMessage += `Git Error: ${(error as any).stderr}`;
		} else if (axios.isAxiosError(error)) {
			const url = error.config?.url || '';
			const status = error.response?.status;
			const responseData = error.response?.data;

			// Determine which API caused the error based on URL
			if (url.includes('anthropic.com')) {
				errorMessage += `Claude API Error (${status}): ${responseData?.error?.message || error.message}`;
			} else if (url.includes('z.ai') || url.includes('bigmodel.cn')) {
				errorMessage += `GLM API Error (${status}): ${responseData?.error?.message || error.message}`;
			} else if (url.includes('huggingface.co') || url.includes('router.huggingface.co')) {
				const hfError = responseData?.error || responseData?.message || error.message;
				errorMessage += `Hugging Face API Error (${status}): ${hfError}`;
				if (status === 410) {
					errorMessage += '\nThe model may not be available. Try a different model like "Qwen/Qwen2.5-Coder-7B-Instruct" or "mistralai/Mistral-7B-Instruct-v0.3"';
				} else if (status === 503) {
					errorMessage += '\nThe model is loading. Please try again in a few seconds.';
				}
			} else if (url.includes('generativelanguage.googleapis.com')) {
				const geminiError = responseData?.error?.message || error.message;
				errorMessage += `Gemini API Error (${status}): ${geminiError}`;
				if (status === 429) {
					errorMessage += '\nRate limit exceeded. Free tier allows 15 RPM for Flash, 5 RPM for Pro.';
				} else if (status === 503) {
					errorMessage += '\nThe model is loading. Please try again in a few seconds.';
				}
			} else if (url.includes('api.mistral.ai')) {
				const mistralError = responseData?.error?.message || responseData?.message || error.message;
				errorMessage += `Mistral API Error (${status}): ${mistralError}`;
				if (status === 429) {
					errorMessage += '\nRate limit exceeded. Please wait and try again.';
				}
			} else if (url.includes('api.minimax.io')) {
				const minimaxError = responseData?.error?.message || responseData?.message || error.message;
				errorMessage += `MiniMax API Error (${status}): ${minimaxError}`;
				if (status === 429) {
					errorMessage += '\nRate limit exceeded. Please wait and try again.';
				}
			} else if (url.includes('/chat/completions') && !url.includes('localhost:11434')) {
				// OpenAI-compatible provider
				const oaiError = responseData?.error?.message || responseData?.message || error.message;
				errorMessage += `OpenAI-compatible API Error (${status}): ${oaiError}`;
				if (!status || error.code === 'ECONNREFUSED') {
					errorMessage += '\nMake sure your server (LM Studio, vLLM, LocalAI, etc.) is running.';
					errorMessage += '\nCheck the endpoint in Settings > Ollama Code Review > OpenAI Compatible > Endpoint';
				} else if (status === 429) {
					errorMessage += '\nRate limit exceeded. Please wait and try again.';
				}
			} else {
				errorMessage += `Ollama API Error: ${error.message}. Is Ollama running? Check the endpoint in settings.`;
			}
		} else if (error instanceof Error) {
			errorMessage += `${error.message}`;
		} else {
			errorMessage += `An unexpected error occurred: ${String(error)}`;
		}

		vscode.window.showErrorMessage(errorMessage, { modal: true });
		console.error(error);

		outputChannel.appendLine("\n--- ERROR ---");
		outputChannel.appendLine(errorMessage);
		outputChannel.show(true);
	}

	return handleError;
}
