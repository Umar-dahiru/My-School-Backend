import { config } from '../../config.js';
import { createGeminiProvider } from './geminiProvider.js';
import { AiProviderError } from './geminiProvider.js';

/**
 * Single-provider gateway. It is disabled by default and never falls back to
 * a paid model, a different provider, or a locally billed service.
 */
export async function generateAiText(input, { fetchImpl } = {}) {
  if (!config.ai.enabled) {
    throw new AiProviderError('AI_DISABLED', 'AI assistance is disabled for this deployment.');
  }
  if (!config.ai.apiKey) {
    throw new AiProviderError('AI_NOT_CONFIGURED', 'The free Gemini API key has not been configured.');
  }

  const provider = createGeminiProvider({
    apiKey: config.ai.apiKey,
    model: config.ai.model,
    timeoutMs: config.ai.timeoutMs,
    fetchImpl,
  });

  return provider.generateText({
    ...input,
    maxOutputTokens: Math.min(input?.maxOutputTokens || config.ai.maxOutputTokens, config.ai.maxOutputTokens),
  });
}
