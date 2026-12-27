export function createAiRateLimiter({ maxRequests = 10, windowMs = 60_000, now = () => Date.now() } = {}) {
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1) throw new RangeError('maxRequests must be positive');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new RangeError('windowMs must be positive');
  const requestsByClient = new Map();
  return {
    consume(clientKey) {
      const currentTime = now();
      for (const [storedClient, timestamps] of requestsByClient) {
        const active = timestamps.filter((timestamp) => currentTime - timestamp < windowMs);
        if (active.length === 0) requestsByClient.delete(storedClient);
        else requestsByClient.set(storedClient, active);
      }
      const recent = (requestsByClient.get(clientKey) ?? []).filter((timestamp) => currentTime - timestamp < windowMs);
      if (recent.length >= maxRequests) {
        const error = new Error('AI request rate limit exceeded; try again shortly');
        error.status = 429;
        throw error;
      }
      recent.push(currentTime);
      requestsByClient.set(clientKey, recent);
    },
  };
}
