function parseDuration(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text) * 1000;

  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)];
  if (!parts.length || parts.map((part) => part[0]).join('') !== text) return null;
  const multipliers = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return parts.reduce((total, part) => total + Number(part[1]) * multipliers[part[2]], 0);
}

function parseRetryAfter(value, now) {
  const duration = parseDuration(value);
  if (duration !== null) return duration;
  if (typeof value !== 'string') return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function maxDelay(values) {
  const delays = values.filter((value) => Number.isFinite(value) && value >= 0);
  return delays.length ? Math.max(...delays) : null;
}

function coordinatorError(code, message, retryAfterMs) {
  const error = new Error(message);
  error.code = code;
  error.status = 503;
  if (Number.isFinite(retryAfterMs)) error.retryAfterMs = retryAfterMs;
  return error;
}

export function createAiRequestCoordinator(provider, {
  commentaryDailyBudget = 24,
  interactiveQueueLimit = 20,
  rateLimitFallbackMs = 60_000,
  rateLimitMaxBackoffMs = 86_400_000,
  now = () => Date.now(),
  logger = console,
} = {}) {
  if (!provider || (typeof provider.complete !== 'function' && typeof provider.completeDetailed !== 'function')) {
    throw new TypeError('provider must expose complete or completeDetailed');
  }
  if (!Number.isSafeInteger(commentaryDailyBudget) || commentaryDailyBudget < 0) throw new RangeError('commentaryDailyBudget must be a nonnegative integer');
  if (!Number.isSafeInteger(interactiveQueueLimit) || interactiveQueueLimit < 1) throw new RangeError('interactiveQueueLimit must be positive');
  if (!Number.isSafeInteger(rateLimitFallbackMs) || rateLimitFallbackMs < 1000) throw new RangeError('rateLimitFallbackMs must be at least 1000');
  if (!Number.isSafeInteger(rateLimitMaxBackoffMs) || rateLimitMaxBackoffMs < rateLimitFallbackMs) throw new RangeError('rateLimitMaxBackoffMs must be at least the fallback delay');

  const queue = [];
  const dayMs = 86_400_000;
  let activeRequest = null;
  let blockedUntil = 0;
  let rateLimitFailures = 0;
  let commentaryWindowStartedAt = now();
  let commentaryRequests = 0;

  function resetCommentaryWindow(currentTime) {
    if (currentTime - commentaryWindowStartedAt >= dayMs) {
      commentaryWindowStartedAt = currentTime;
      commentaryRequests = 0;
    }
  }

  function rateLimitDelay(rateLimit = {}) {
    return maxDelay([
      parseRetryAfter(rateLimit.retryAfter, now()),
      parseDuration(rateLimit.resetRequests),
      parseDuration(rateLimit.resetTokens),
    ]);
  }

  function makeBlockedError() {
    return coordinatorError('AI_PROVIDER_RATE_LIMITED', 'AI provider is rate limited; try again later', Math.max(0, blockedUntil - now()));
  }

  function rejectQueuedForCircuit() {
    const error = makeBlockedError();
    while (queue.length) queue.shift().reject(error);
  }

  function updateFromSuccess(rateLimit = {}) {
    const requestEmpty = Number(rateLimit.remainingRequests) === 0;
    const tokenEmpty = Number(rateLimit.remainingTokens) === 0;
    if (!requestEmpty && !tokenEmpty) {
      rateLimitFailures = 0;
      return;
    }
    const reset = maxDelay([
      requestEmpty ? parseDuration(rateLimit.resetRequests) : null,
      tokenEmpty ? parseDuration(rateLimit.resetTokens) : null,
    ]);
    if (reset !== null) blockedUntil = Math.max(blockedUntil, now() + reset);
  }

  function openCircuit(rateLimit = {}) {
    rateLimitFailures += 1;
    const exponentialDelay = Math.min(rateLimitFallbackMs * (2 ** Math.min(rateLimitFailures - 1, 16)), rateLimitMaxBackoffMs);
    const indicatedDelay = rateLimitDelay(rateLimit) ?? 0;
    const delay = Math.max(exponentialDelay, indicatedDelay);
    blockedUntil = Math.max(blockedUntil, now() + delay);
    logger.warn?.('AI provider rate limit circuit opened', {
      retryAfterMs: delay,
      remainingRequests: rateLimit.remainingRequests,
      resetRequests: rateLimit.resetRequests,
      remainingTokens: rateLimit.remainingTokens,
      resetTokens: rateLimit.resetTokens,
    });
    rejectQueuedForCircuit();
  }

  async function callProvider(input, signal) {
    if (typeof provider.completeDetailed === 'function') {
      const result = await provider.completeDetailed({ ...input, signal });
      updateFromSuccess(result.rateLimit);
      return result.content;
    }
    return provider.complete({ ...input, signal });
  }

  async function runInteractiveQueue() {
    if (activeRequest || queue.length === 0) return;
    if (blockedUntil > now()) {
      rejectQueuedForCircuit();
      return;
    }
    const job = queue.shift();
    const currentJob = { priority: 'interactive', controller: null };
    activeRequest = currentJob;
    try {
      job.resolve(await callProvider(job.input));
    } catch (error) {
      if (error?.status === 429 || error?.code === 'AI_PROVIDER_HTTP_ERROR' && error.status === 429) {
        openCircuit(error.rateLimit);
        job.reject(makeBlockedError());
      } else {
        job.reject(error);
      }
    } finally {
      if (activeRequest === currentJob) activeRequest = null;
      queueMicrotask(() => { void runInteractiveQueue(); });
    }
  }

  return {
    complete(request) {
      const { feature = 'ask', priority = feature === 'commentary' ? 'background' : 'interactive', ...input } = request;
      const currentTime = now();
      resetCommentaryWindow(currentTime);
      if (blockedUntil > currentTime) throw makeBlockedError();

      if (feature === 'commentary') {
        if (commentaryRequests >= commentaryDailyBudget) {
          throw coordinatorError('AI_COMMENTARY_BUDGET_EXHAUSTED', 'Daily AI commentary request budget is exhausted');
        }
        // Background work never waits in memory. Interactive work takes the slot first.
        if (activeRequest || queue.length > 0 || priority !== 'background') {
          throw coordinatorError('AI_BACKGROUND_SKIPPED', 'Background AI request skipped for interactive traffic');
        }
        commentaryRequests += 1;
        const controller = new AbortController();
        const currentJob = { priority: 'background', controller };
        activeRequest = currentJob;
        return callProvider(input, controller.signal).catch((error) => {
          if (error?.status === 429 || error?.code === 'AI_PROVIDER_HTTP_ERROR' && error.status === 429) openCircuit(error.rateLimit);
          throw error;
        }).finally(() => {
          if (activeRequest === currentJob) activeRequest = null;
          queueMicrotask(() => { void runInteractiveQueue(); });
        });
      }

      if (priority !== 'interactive') throw new TypeError('Only commentary may use background priority');
      if (queue.length >= interactiveQueueLimit) {
        throw coordinatorError('AI_INTERACTIVE_QUEUE_FULL', 'AI provider is busy; try again shortly');
      }
      if (activeRequest?.priority === 'background') activeRequest.controller.abort();
      return new Promise((resolve, reject) => {
        queue.push({ input, resolve, reject });
        void runInteractiveQueue();
      });
    },
    getStatus() {
      resetCommentaryWindow(now());
      return {
        blockedUntil,
        interactiveQueueLength: queue.length,
        commentaryRequests,
        commentaryDailyBudget,
        active: Boolean(activeRequest),
      };
    },
  };
}
