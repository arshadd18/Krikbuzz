import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiRequestCoordinator } from '../src/modules/ai/ai-request-coordinator.js';
import { createOpenAiCompatibleProvider } from '../src/modules/ai/llm-provider.js';

function responseHeaders(values) {
  return { get(name) { return values[name.toLowerCase()] ?? null; } };
}

test('Groq provider captures Retry-After and all request/token rate-limit headers on 429', async () => {
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'test-key', model: 'test-model',
    fetchFn: async () => ({
      ok: false,
      status: 429,
      headers: responseHeaders({
        'retry-after': '5',
        'x-ratelimit-limit-requests': '30',
        'x-ratelimit-remaining-requests': '0',
        'x-ratelimit-reset-requests': '1m30s',
        'x-ratelimit-limit-tokens': '6000',
        'x-ratelimit-remaining-tokens': '0',
        'x-ratelimit-reset-tokens': '2m',
      }),
    }),
  });

  await assert.rejects(provider.completeDetailed({ systemPrompt: 's', userPrompt: 'u' }), (error) => {
    assert.equal(error.status, 429);
    assert.deepEqual(error.rateLimit, {
      retryAfter: '5', limitRequests: '30', remainingRequests: '0', resetRequests: '1m30s',
      limitTokens: '6000', remainingTokens: '0', resetTokens: '2m',
    });
    return true;
  });
});

test('429 opens a circuit using the longest Retry-After or reset and blocks repeat provider calls', async () => {
  let currentTime = 1000;
  let providerCalls = 0;
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'test-key', model: 'test-model',
    fetchFn: async () => {
      providerCalls += 1;
      if (providerCalls === 1) return {
        ok: false,
        status: 429,
        headers: responseHeaders({ 'retry-after': '5', 'x-ratelimit-reset-requests': '1m30s', 'x-ratelimit-reset-tokens': '2m' }),
      };
      return { ok: true, headers: responseHeaders({}), async json() { return { choices: [{ message: { content: 'ok' } }] }; } };
    },
  });
  const coordinator = createAiRequestCoordinator(provider, {
    now: () => currentTime,
    rateLimitFallbackMs: 1000,
    rateLimitMaxBackoffMs: 300_000,
  });

  await assert.rejects(async () => coordinator.complete({ feature: 'ask', priority: 'interactive', systemPrompt: 's', userPrompt: 'u' }), { code: 'AI_PROVIDER_RATE_LIMITED' });
  assert.equal(coordinator.getStatus().blockedUntil, currentTime + 120_000);
  for (let index = 0; index < 3; index += 1) {
    await assert.rejects(async () => coordinator.complete({ feature: 'moderation', priority: 'interactive', systemPrompt: 's', userPrompt: 'u' }), { code: 'AI_PROVIDER_RATE_LIMITED' });
  }
  assert.equal(providerCalls, 1);

  currentTime += 120_000;
  assert.equal(await coordinator.complete({ feature: 'ask', priority: 'interactive', systemPrompt: 's', userPrompt: 'u' }), 'ok');
  assert.equal(providerCalls, 2);
});

test('commentary budget caps background requests for a rolling day and resets after a day', async () => {
  let currentTime = 0;
  let providerCalls = 0;
  const coordinator = createAiRequestCoordinator({ async complete() { providerCalls += 1; return 'ok'; } }, {
    now: () => currentTime,
    commentaryDailyBudget: 2,
  });
  const request = () => coordinator.complete({ feature: 'commentary', priority: 'background', systemPrompt: 's', userPrompt: 'u' });

  await request();
  await request();
  await assert.rejects(async () => request(), { code: 'AI_COMMENTARY_BUDGET_EXHAUSTED' });
  assert.equal(providerCalls, 2);

  currentTime += 86_400_000;
  await request();
  assert.equal(providerCalls, 3);
});

test('interactive requests preempt active background work and background calls are skipped while interactive work waits', async () => {
  const started = [];
  let releaseInteractive;
  const interactiveWait = new Promise((resolve) => { releaseInteractive = resolve; });
  const provider = { async complete(input) {
    started.push(input.userPrompt);
    if (input.userPrompt === 'background') {
      await new Promise((resolve, reject) => input.signal.addEventListener('abort', () => {
        const error = new Error('cancelled');
        error.code = 'AI_REQUEST_CANCELLED';
        reject(error);
      }, { once: true }));
    }
    if (input.userPrompt === 'interactive') await interactiveWait;
    return 'ok';
  } };
  const coordinator = createAiRequestCoordinator(provider);
  const background = coordinator.complete({ feature: 'commentary', priority: 'background', systemPrompt: 's', userPrompt: 'background' });
  await Promise.resolve();
  const interactive = coordinator.complete({ feature: 'moderation', priority: 'interactive', systemPrompt: 's', userPrompt: 'interactive' });
  await assert.rejects(async () => background, { code: 'AI_REQUEST_CANCELLED' });
  await assert.rejects(async () => coordinator.complete({ feature: 'commentary', priority: 'background', systemPrompt: 's', userPrompt: 'background-skip' }), { code: 'AI_BACKGROUND_SKIPPED' });

  releaseInteractive();
  assert.equal(await interactive, 'ok');
  assert.deepEqual(started, ['background', 'interactive']);
});

test('interactive queue is bounded instead of growing without limit', async () => {
  let releaseActive;
  const wait = new Promise((resolve) => { releaseActive = resolve; });
  const coordinator = createAiRequestCoordinator({ async complete() { await wait; return 'ok'; } }, { interactiveQueueLimit: 1 });
  const active = coordinator.complete({ feature: 'ask', priority: 'interactive', systemPrompt: 's', userPrompt: 'active' });
  await Promise.resolve();
  const queued = coordinator.complete({ feature: 'ask', priority: 'interactive', systemPrompt: 's', userPrompt: 'queued' });
  await assert.rejects(async () => coordinator.complete({ feature: 'moderation', priority: 'interactive', systemPrompt: 's', userPrompt: 'overflow' }), { code: 'AI_INTERACTIVE_QUEUE_FULL' });
  releaseActive();
  await Promise.all([active, queued]);
});
