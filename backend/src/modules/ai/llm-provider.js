const RATE_LIMIT_HEADER_NAMES = {
  retryAfter: 'retry-after',
  limitRequests: 'x-ratelimit-limit-requests',
  remainingRequests: 'x-ratelimit-remaining-requests',
  resetRequests: 'x-ratelimit-reset-requests',
  limitTokens: 'x-ratelimit-limit-tokens',
  remainingTokens: 'x-ratelimit-remaining-tokens',
  resetTokens: 'x-ratelimit-reset-tokens',
};

function readRateLimitHeaders(headers) {
  const result = {};
  for (const [field, headerName] of Object.entries(RATE_LIMIT_HEADER_NAMES)) {
    const value = headers?.get?.(headerName);
    if (value !== null && value !== undefined && value !== '') result[field] = value;
  }
  return result;
}

export function createOpenAiCompatibleProvider({ baseUrl, apiKey, model, fetchFn = globalThis.fetch, timeoutMs = 15_000 }) {
  if (!baseUrl || !apiKey || !model) throw new TypeError('baseUrl, apiKey and model are required');
  if (typeof fetchFn !== 'function') throw new TypeError('fetchFn must be a function');
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function completeDetailed({ systemPrompt, userPrompt, maxTokens = 300, signal }) {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      let response;
      try {
        response = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: maxTokens,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: requestSignal,
        });
      } catch (cause) {
        const error = new Error('AI provider request failed');
        error.code = signal?.aborted
          ? 'AI_REQUEST_CANCELLED'
          : cause?.name === 'TimeoutError' || cause?.name === 'AbortError'
            ? 'AI_PROVIDER_TIMEOUT'
            : 'AI_PROVIDER_NETWORK_ERROR';
        throw error;
      }
      const rateLimit = readRateLimitHeaders(response.headers);
      if (!response.ok) {
        const error = new Error('AI provider request failed');
        error.code = 'AI_PROVIDER_HTTP_ERROR';
        error.status = response.status;
        error.rateLimit = rateLimit;
        throw error;
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        const error = new Error('AI provider returned an invalid response');
        error.code = 'AI_PROVIDER_INVALID_JSON';
        throw error;
      }
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim() === '') {
        const error = new Error('AI provider returned an invalid response');
        error.code = 'AI_PROVIDER_EMPTY_CONTENT';
        throw error;
      }
      return { content: content.trim(), rateLimit };
  }

  return {
    completeDetailed,
    async complete(input) {
      return (await completeDetailed(input)).content;
    },
  };
}

export function createLlmProviderFromEnvironment(environment = process.env, options = {}) {
  const baseUrl = environment.AI_BASE_URL;
  const apiKey = environment.AI_API_KEY;
  const model = environment.AI_MODEL;
  if (!baseUrl && !apiKey && !model) return null;
  if (!baseUrl || !apiKey || !model) {
    throw new Error('Configure AI_BASE_URL, AI_API_KEY, and AI_MODEL together');
  }
  return createOpenAiCompatibleProvider({ baseUrl, apiKey, model, ...options });
}
