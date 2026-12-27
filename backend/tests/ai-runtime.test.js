import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedAiProvider, getSharedAiProvider } from '../src/modules/ai/ai-runtime.js';

const validStringEnv = {
  AI_BASE_URL: 'https://llm.example/v1',
  AI_API_KEY: 'dummy-test-key',
  AI_MODEL: 'dummy-model',
  AI_PROVIDER_TIMEOUT_MS: '5000',
  AI_INTERACTIVE_QUEUE_LIMIT: '12',
  AI_COMMENTARY_REQUESTS_PER_DAY: '250',
  AI_COMMENTARY_SAMPLE_BOUNDARIES: 'true',
  AI_COMMENTARY_SAMPLE_WICKETS: 'true',
  AI_COMMENTARY_SAMPLE_OVER_COMPLETIONS: 'true',
  AI_RATE_LIMIT_FALLBACK_MS: '30000',
  AI_RATE_LIMIT_MAX_BACKOFF_MS: '120000',
};

test('createSharedAiProvider coerces stringified numeric environment values', () => {
  let providerCalls = 0;
  let capturedTimeout;
  const coordinator = createSharedAiProvider(validStringEnv, {
    createProvider: (_env, options) => {
      providerCalls += 1;
      capturedTimeout = options.timeoutMs;
      return { async complete() { return 'ok'; } };
    },
  });

  assert.equal(providerCalls, 1);
  assert.equal(capturedTimeout, 5000);
  assert.equal(coordinator.getStatus().commentaryDailyBudget, 250);
});

test('createSharedAiProvider accepts validated numeric and boolean environment values', () => {
  const validatedEnv = {
    AI_BASE_URL: 'https://llm.example/v1',
    AI_API_KEY: 'dummy-test-key',
    AI_MODEL: 'dummy-model',
    AI_PROVIDER_TIMEOUT_MS: 8000,
    AI_INTERACTIVE_QUEUE_LIMIT: 15,
    AI_COMMENTARY_REQUESTS_PER_DAY: 500,
    AI_COMMENTARY_SAMPLE_BOUNDARIES: true,
    AI_COMMENTARY_SAMPLE_WICKETS: false,
    AI_COMMENTARY_SAMPLE_OVER_COMPLETIONS: true,
    AI_RATE_LIMIT_FALLBACK_MS: 45000,
    AI_RATE_LIMIT_MAX_BACKOFF_MS: 90000,
  };

  const coordinator = createSharedAiProvider(validatedEnv, {
    createProvider: () => ({ async complete() { return 'ok'; } }),
  });

  assert.equal(coordinator.getStatus().commentaryDailyBudget, 500);
});

test('createSharedAiProvider returns null safely when AI configuration is missing', () => {
  assert.equal(createSharedAiProvider({}), null);
});

test('createSharedAiProvider rejects invalid AI configuration consistently with env validation', () => {
  assert.throws(
    () => createSharedAiProvider({ AI_BASE_URL: 'https://llm.example/v1' }),
    /Invalid environment configuration.*AI_BASE_URL, AI_API_KEY, and AI_MODEL/,
  );
  assert.throws(
    () => createSharedAiProvider({ ...validStringEnv, AI_COMMENTARY_REQUESTS_PER_DAY: 'not-a-number' }),
    /Invalid environment configuration/,
  );
  assert.throws(
    () => createSharedAiProvider({ ...validStringEnv, AI_RATE_LIMIT_FALLBACK_MS: '60000', AI_RATE_LIMIT_MAX_BACKOFF_MS: '10000' }),
    /Invalid environment configuration.*AI_RATE_LIMIT_MAX_BACKOFF_MS/,
  );
});

test('getSharedAiProvider returns the exact same instance across repeated calls', () => {
  const first = getSharedAiProvider(validStringEnv);
  const second = getSharedAiProvider({});
  assert.ok(first);
  assert.equal(first, second);
});
