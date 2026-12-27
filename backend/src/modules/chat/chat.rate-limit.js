export function createChatRateLimiter({ maxMessages = 5, windowMs = 10_000, now = () => Date.now() } = {}) {
  if (!Number.isSafeInteger(maxMessages) || maxMessages < 1) throw new RangeError('maxMessages must be positive');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new RangeError('windowMs must be positive');

  const timestampsByUser = new Map();
  return {
    consume(userId) {
      const currentTime = now();
      for (const [storedUserId, timestamps] of timestampsByUser) {
        const recent = timestamps.filter((timestamp) => currentTime - timestamp < windowMs);
        if (recent.length === 0) timestampsByUser.delete(storedUserId);
        else timestampsByUser.set(storedUserId, recent);
      }

      const timestamps = timestampsByUser.get(userId) ?? [];
      if (timestamps.length >= maxMessages) {
        const error = new Error('Chat message rate limit exceeded; try again shortly');
        error.status = 429;
        throw error;
      }
      timestamps.push(currentTime);
      timestampsByUser.set(userId, timestamps);
    },
  };
}
