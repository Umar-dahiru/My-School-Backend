export const AI_PROVIDER = 'gemini';
export const AI_FREE_MODEL = 'gemini-3.8-flash';

export class AiProviderError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Gemini Developer API adapter. The model is deliberately pinned to the
 * approved free-tier model; there is no paid-model or alternate-provider
 * fallback. Callers inject fetch in tests so no live provider call is needed.
 */
export function createGeminiProvider({
  apiKey,
  model = AI_FREE_MODEL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000,
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new AiProviderError('AI_NOT_CONFIGURED', 'The AI provider is not configured.');
  }
  if (model !== AI_FREE_MODEL) {
    throw new AiProviderError('AI_MODEL_NOT_ALLOWED', 'Only the approved free-tier Gemini model is enabled.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new AiProviderError('AI_FETCH_UNAVAILABLE', 'The server does not support outbound AI requests.');
  }

  return {
    provider: AI_PROVIDER,
    model,

    async generateText({
      systemInstruction,
      prompt,
      maxOutputTokens = 400,
      temperature = 0.3,
    } = {}) {
      if (typeof systemInstruction !== 'string' || !systemInstruction.trim() ||
          typeof prompt !== 'string' || !prompt.trim()) {
        throw new AiProviderError('AI_INVALID_INPUT', 'A system instruction and prompt are required.');
      }

      const tokenLimit = Math.max(32, Math.min(800, Number(maxOutputTokens) || 400));
      const safeTemperature = Math.max(0, Math.min(0.7, Number(temperature) || 0));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30000, timeoutMs)));

      try {
        const response = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${AI_FREE_MODEL}:generateContent`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            signal: controller.signal,
            body: JSON.stringify({
              system_instruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: safeTemperature,
                maxOutputTokens: tokenLimit,
                responseMimeType: 'text/plain',
              },
            }),
          }
        );

        if (response.status === 429) {
          throw new AiProviderError('AI_QUOTA_EXCEEDED', 'The free AI quota is currently exhausted. Use the manual workflow and try again after the quota resets.', 429);
        }
        if (!response.ok) {
          throw new AiProviderError(
            response.status >= 500 ? 'AI_PROVIDER_UNAVAILABLE' : 'AI_PROVIDER_REJECTED',
            'The AI provider could not complete this request.',
            response.status
          );
        }

        const payload = await response.json();
        const text = (payload?.candidates?.[0]?.content?.parts || [])
          .map((part) => typeof part.text === 'string' ? part.text : '')
          .join('')
          .trim();

        if (!text) {
          const blocked = payload?.promptFeedback?.blockReason ||
            payload?.candidates?.[0]?.finishReason;
          throw new AiProviderError(
            'AI_EMPTY_RESPONSE',
            blocked ? 'The AI provider did not return a usable draft.' : 'The AI provider returned an empty response.'
          );
        }

        return {
          text,
          provider: AI_PROVIDER,
          model: AI_FREE_MODEL,
          usage: payload.usageMetadata || null,
        };
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        if (error?.name === 'AbortError') {
          throw new AiProviderError('AI_TIMEOUT', 'The AI provider took too long to respond.');
        }
        throw new AiProviderError('AI_NETWORK_ERROR', 'The AI provider is temporarily unreachable.');
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
