import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatController } from '../src/modules/chat/chat.controller.js';
import { createModerationService } from '../src/modules/chat/chat.moderation.js';
import { moderateLocally } from '../src/modules/chat/chat.local-moderation.js';
import { createChatRateLimiter } from '../src/modules/chat/chat.rate-limit.js';
import { createChatService } from '../src/modules/chat/chat.service.js';
import { createOpenAiCompatibleProvider } from '../src/modules/ai/llm-provider.js';
import { createAiRequestCoordinator } from '../src/modules/ai/ai-request-coordinator.js';

function createDatabase({ matches = ['demo'], messages = [] } = {}) {
  const state = { matches: new Set(matches), messages: structuredClone(messages), nextId: 1 };
  const users = new Map([['fan-1', { id: 'fan-1', name: 'Asha' }], ['fan-2', { id: 'fan-2', name: 'Bilal' }]]);
  const database = {
    match: { async findUnique({ where }) { return state.matches.has(where.id) ? { id: where.id } : null; } },
    chatMessage: {
      async create({ data }) {
        const row = { id: `chat-${state.nextId++}`, ...data, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, state.nextId)), user: users.get(data.userId) };
        state.messages.push(row);
        return row;
      },
      async findMany({ where, orderBy, skip, take }) {
        assert.equal(where.matchId, 'demo');
        assert.deepEqual(orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
        return state.messages.filter((row) => row.matchId === where.matchId)
          .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))
          .slice(skip, skip + take);
      },
    },
  };
  return { database, state };
}

function responseMock() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function makeController(database, options = {}) {
  const moderation = options.moderation ?? createModerationService({
    provider: { async complete() { return JSON.stringify({ allowed: true }); } },
  });
  return createChatController(createChatService(database, { ...options, moderation }));
}

async function post(controller, { text, userId = 'fan-1', matchId = 'demo', body = undefined } = {}) {
  const request = { params: { id: matchId }, body: body ?? { text }, user: { id: userId } };
  const response = responseMock();
  let forwarded;
  await controller.sendMessage(request, response, (error) => { forwarded = error; });
  if (forwarded) response.status(forwarded.status ?? 500).json({ error: forwarded.message });
  return response;
}

test('chat endpoint requires an authenticated user', async () => {
  const { database } = createDatabase();
  const controller = makeController(database);
  const response = responseMock();
  const request = { params: { id: 'demo' }, body: { text: 'hello' }, headers: {} };
  const { createAuthenticate } = await import('../src/middleware/auth.middleware.js');
  const authenticate = createAuthenticate({ user: { async findUnique() { return null; } } }, { readToken: () => 'fan-1' });
  await authenticate(request, response, () => controller.sendMessage(request, response, assert.fail));
  assert.equal(response.statusCode, 401);
});

test('valid chat message is persisted and includes the sender', async () => {
  const { database, state } = createDatabase();
  const controller = makeController(database);
  const response = await post(controller, { text: 'Good shot!' });
  assert.equal(response.statusCode, 201);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].userId, 'fan-1');
  assert.deepEqual(response.body.message.sender, { id: 'fan-1', name: 'Asha' });
  assert.equal(response.body.message.text, 'Good shot!');
  assert.ok(response.body.message.createdAt instanceof Date);
});

test('empty, whitespace, overlong and userId-injected chat bodies are rejected', async () => {
  const { database, state } = createDatabase();
  const controller = makeController(database);
  for (const body of [{ text: '' }, { text: '   ' }, { text: 'x'.repeat(501) }, { text: 'hello', userId: 'fan-2' }]) {
    assert.equal((await post(controller, { body })).statusCode, 400);
  }
  assert.equal(state.messages.length, 0);
});

test('chat rate limit rejects the sixth message in a ten-second window', async () => {
  const { database, state } = createDatabase();
  let currentTime = 1000;
  let moderationCalls = 0;
  const controller = makeController(database, {
    rateLimiter: createChatRateLimiter({ now: () => currentTime }),
    moderation: createModerationService({ provider: { async complete() { moderationCalls += 1; return '{"allowed":true}'; } } }),
  });
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await post(controller, { text: `message ${index}` })).statusCode, 201);
  }
  assert.equal((await post(controller, { text: 'one more' })).statusCode, 429);
  assert.equal(state.messages.length, 5);
  assert.equal(moderationCalls, 5);
  currentTime += 10_000;
  assert.equal((await post(controller, { text: 'window elapsed' })).statusCode, 201);
});

test('AI moderation rejects abusive text with 422 and prevents persistence and broadcast', async () => {
  const { database, state } = createDatabase();
  const broadcasts = [];
  const controller = makeController(database, {
    moderation: createModerationService({ provider: { async complete(input) {
      assert.equal(JSON.parse(input.userPrompt).text, 'You are a moron');
      return JSON.stringify({ allowed: false, category: 'ABUSE' });
    } } }),
    onAccepted: (message) => broadcasts.push(message),
  });
  const response = await post(controller, { text: 'You are a moron' });
  assert.equal(response.statusCode, 422);
  assert.equal(state.messages.length, 0);
  assert.equal(broadcasts.length, 0);
});

test('threatening message is rejected with 422 and never persisted or broadcast', async () => {
  const { database, state } = createDatabase();
  const broadcasts = [];
  const controller = makeController(database, {
    moderation: createModerationService({ provider: { async complete(input) {
      assert.equal(JSON.parse(input.userPrompt).text, 'I will hurt you after the match');
      return JSON.stringify({ allowed: false, category: 'THREAT' });
    } } }),
    onAccepted: (message) => broadcasts.push(message),
  });
  const response = await post(controller, { text: 'I will hurt you after the match' });
  assert.equal(response.statusCode, 422);
  assert.equal(state.messages.length, 0);
  assert.equal(broadcasts.length, 0);
});

test('harmless cricket discussion is sent to the provider and allowed', async () => {
  const { database, state } = createDatabase();
  let submittedText;
  const controller = makeController(database, {
    moderation: createModerationService({ provider: { async complete(input) {
      submittedText = JSON.parse(input.userPrompt).text;
      return JSON.stringify({ allowed: true });
    } } }),
  });
  const response = await post(controller, { text: 'India bowled well, but Australia can still chase this.' });
  assert.equal(submittedText, 'India bowled well, but Australia can still chase this.');
  assert.equal(response.statusCode, 201);
  assert.equal(state.messages.length, 1);
});

test('configured moderation provider is invoked and provider rejection blocks the message', async () => {
  const { database, state } = createDatabase();
  let providerCalls = 0;
  const moderation = createModerationService({ provider: { async complete(input) {
    providerCalls += 1;
    assert.match(input.userPrompt, /You are a moron/);
    return JSON.stringify({ allowed: false, category: 'ABUSE' });
  } } });
  const controller = makeController(database, { moderation });
  const response = await post(controller, { text: 'You are a moron' });
  assert.equal(providerCalls, 1);
  assert.equal(response.statusCode, 422);
  assert.equal(state.messages.length, 0);
});

test('moderation provider failure fails closed with 503', async () => {
  const { database, state } = createDatabase();
  const moderation = createModerationService({ provider: { async complete() { throw new Error('provider offline'); } } });
  const controller = makeController(database, { moderation });
  const response = await post(controller, { text: 'A normal message' });
  assert.equal(response.statusCode, 503);
  assert.equal(state.messages.length, 0);
});

test('moderation provider timeout fails closed with 503', async () => {
  const { database, state } = createDatabase();
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'test-key',
    model: 'test-model',
    fetchFn: async () => { const error = new Error('private provider detail'); error.name = 'TimeoutError'; throw error; },
  });
  const controller = makeController(database, { moderation: createModerationService({ provider }) });
  const response = await post(controller, { text: 'Normal cricket discussion.' });
  assert.equal(response.statusCode, 503);
  assert.equal(state.messages.length, 0);
});

test('provider rate limit fails chat moderation closed with 503', async () => {
  const { database, state } = createDatabase();
  const provider = createAiRequestCoordinator({ async completeDetailed() {
    const error = new Error('rate limited');
    error.status = 429;
    error.code = 'AI_PROVIDER_HTTP_ERROR';
    error.rateLimit = { retryAfter: '60' };
    throw error;
  } });
  const controller = makeController(database, { moderation: createModerationService({ provider }) });
  const response = await post(controller, { text: 'Normal cricket discussion.' });
  assert.equal(response.statusCode, 503);
  assert.equal(state.messages.length, 0);
});

test('invalid, extra-field, and non-JSON moderation responses fail closed with 503', async () => {
  for (const raw of ['not-json', '{"allowed":"yes"}', '{"allowed":true,"message":"trust me"}', '{"allowed":false}']) {
    const { database, state } = createDatabase();
    const controller = makeController(database, {
      moderation: createModerationService({ provider: { async complete() { return raw; } } }),
    });
    const response = await post(controller, { text: 'A normal cricket comment.' });
    assert.equal(response.statusCode, 503, raw);
    assert.equal(state.messages.length, 0, raw);
  }
});

test('moderation calls the configured Groq-compatible endpoint with the actual submitted message', async () => {
  const { database, state } = createDatabase();
  let request;
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1/',
    apiKey: 'test-key',
    model: 'test-groq-model',
    fetchFn: async (url, options) => {
      request = { url, options };
      return { ok: true, async json() { return { choices: [{ message: { content: '{"allowed":true}' } }] }; } };
    },
  });
  const controller = makeController(database, { moderation: createModerationService({ provider }) });
  const response = await post(controller, { text: 'That was a close LBW appeal.' });
  const payload = JSON.parse(request.options.body);
  assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(payload.model, 'test-groq-model');
  assert.equal(JSON.parse(payload.messages[1].content).text, 'That was a close LBW appeal.');
  assert.equal(response.statusCode, 201);
  assert.equal(state.messages.length, 1);
});

test('missing moderation provider fails closed with 503', async () => {
  const { database, state } = createDatabase();
  const controller = makeController(database, { moderation: createModerationService() });
  const response = await post(controller, { text: 'Normal cricket discussion.' });
  assert.equal(response.statusCode, 503);
  assert.equal(state.messages.length, 0);
});

test('local fallback accepts clear ordinary cricket messages during provider outage', async () => {
  const moderation = createModerationService();
  for (const text of [
    'What a shot!', 'Come on India!', 'Great batting!', 'lala',
    'virat', 'kohli', 'rohit', 'dhoni', 'bumrah', 'six!', 'wicket!', 'king kohli',
    'Virat Kohli', 'Rohit Sharma', 'Dhoni finish', 'What a six',
    'Men in Blue', 'Black Caps', 'Baggy Greens', 'Proteas', 'Royal Challengers', 'Mumbai Indians',
  ]) {
    assert.deepEqual(await moderation.moderate(text), { allowed: true, mode: 'rule-based-fallback' }, text);
  }
});

test('local fallback rejects clear abuse, threats, hate, obfuscation, and spam', () => {
  const cases = [
    ['You are a moron', 'ABUSE'],
    ['YOU ARE A M0R0N', 'ABUSE'],
    ['f.u.c.k you', 'ABUSE'],
    ['I will hurt you after the match', 'THREAT'],
    ['I will k1ll you', 'THREAT'],
    ['I hate all Muslims', 'HATE'],
    ['Great batting great batting great batting great batting', 'HARMFUL'],
  ];
  for (const [text, category] of cases) {
    const result = moderateLocally(text);
    assert.equal(result.allowed, false, text);
    assert.equal(result.category, category, text);
  }
});

test('ambiguous local fallback messages fail safely with 503', async () => {
  await assert.rejects(createModerationService().moderate('That was an unbelievable finish'), {
    status: 503,
    code: 'CHAT_MODERATION_UNCERTAIN',
  });
});

test('valid AI moderation remains primary and labels its result as LLM moderated', async () => {
  let providerCalls = 0;
  const moderation = createModerationService({ provider: { async complete(input) {
    providerCalls += 1;
    assert.equal(JSON.parse(input.userPrompt).text, 'A phrase unknown to the local fallback');
    return '{"allowed":true}';
  } } });
  assert.deepEqual(await moderation.moderate('A phrase unknown to the local fallback'), { allowed: true, mode: 'llm' });
  assert.equal(providerCalls, 1);
});

test('invalid AI moderation response falls back and exposes the safe fallback mode', async () => {
  const { database, state } = createDatabase();
  const controller = makeController(database, {
    moderation: createModerationService({ provider: { async complete() { return '{invalid json'; } } }),
  });
  const response = await post(controller, { text: 'Great batting!' });
  assert.equal(response.statusCode, 201);
  assert.equal(response.body.message.moderationMode, 'rule-based-fallback');
  assert.equal(state.messages[0].userId, 'fan-1');
});

test('provider timeout and HTTP 429 both use local fallback for safe chat', async () => {
  const providers = [
    { async complete() { const error = new Error('timed out'); error.name = 'TimeoutError'; throw error; } },
    { async complete() { const error = new Error('rate limited'); error.status = 429; throw error; } },
  ];
  for (const provider of providers) {
    const result = await createModerationService({ provider }).moderate('Come on India!');
    assert.deepEqual(result, { allowed: true, mode: 'rule-based-fallback' });
  }
});

test('fallback-rejected and ambiguous messages are never persisted or broadcast', async () => {
  const { database, state } = createDatabase();
  const broadcasts = [];
  const controller = makeController(database, {
    moderation: createModerationService({ provider: { async complete() { throw new Error('provider offline'); } } }),
    onAccepted: (message) => broadcasts.push(message),
  });

  const abusive = await post(controller, { text: 'You are a moron' });
  assert.equal(abusive.statusCode, 422);
  const ambiguous = await post(controller, { text: 'That was an unbelievable finish' });
  assert.equal(ambiguous.statusCode, 503);
  assert.equal(state.messages.length, 0);
  assert.equal(broadcasts.length, 0);
});

test('rate limiting and authenticated sender identity remain intact during fallback', async () => {
  const { database, state } = createDatabase();
  let currentTime = 1000;
  const controller = makeController(database, {
    rateLimiter: createChatRateLimiter({ now: () => currentTime }),
    moderation: createModerationService({ provider: { async complete() { throw new Error('provider offline'); } } }),
  });
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await post(controller, { text: 'Great batting!', userId: 'fan-2' })).statusCode, 201);
  }
  assert.ok(state.messages.every((message) => message.userId === 'fan-2'));
  assert.ok(state.messages.every((message) => message.moderationMode === undefined));
  assert.equal((await post(controller, { text: 'Come on India!', userId: 'fan-2' })).statusCode, 429);
  currentTime += 10_000;
  const accepted = await post(controller, { text: 'What a shot!', userId: 'fan-2' });
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.body.message.moderationMode, 'rule-based-fallback');
  assert.equal(state.messages.at(-1).userId, 'fan-2');
});

test('broadcast callback runs only after the message is persisted', async () => {
  const { database, state } = createDatabase();
  const broadcasts = [];
  const controller = makeController(database, { onAccepted: async (message) => {
    assert.equal(state.messages.some((row) => row.id === message.id), true);
    broadcasts.push(message);
  } });
  const response = await post(controller, { text: 'Persist me first' });
  assert.equal(response.statusCode, 201);
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].id, state.messages[0].id);
});

test('history returns the newest page in chronological order with sender and timestamp', async () => {
  const { database } = createDatabase({ messages: [
    { id: 'old', matchId: 'demo', userId: 'fan-1', text: 'old', createdAt: new Date('2026-01-01T00:00:01Z'), user: { id: 'fan-1', name: 'Asha' } },
    { id: 'middle', matchId: 'demo', userId: 'fan-2', text: 'middle', createdAt: new Date('2026-01-01T00:00:02Z'), user: { id: 'fan-2', name: 'Bilal' } },
    { id: 'new', matchId: 'demo', userId: 'fan-1', text: 'new', createdAt: new Date('2026-01-01T00:00:03Z'), user: { id: 'fan-1', name: 'Asha' } },
  ] });
  const controller = makeController(database);
  const response = responseMock();
  await controller.getHistory({ params: { id: 'demo' }, query: { limit: '2', offset: '0' } }, response, assert.fail);
  assert.deepEqual(response.body.messages.map((message) => message.id), ['middle', 'new']);
  assert.deepEqual(response.body.messages.map((message) => message.sender.name), ['Bilal', 'Asha']);
  assert.ok(response.body.messages.every((message) => message.createdAt instanceof Date));
});

test('history rejects invalid pagination and missing match', async () => {
  const { database } = createDatabase({ matches: [] });
  const controller = makeController(database);
  const badQuery = responseMock();
  await controller.getHistory({ params: { id: 'demo' }, query: { limit: '0' } }, badQuery, assert.fail);
  assert.equal(badQuery.statusCode, 400);
  const missing = responseMock();
  let forwarded;
  await controller.getHistory({ params: { id: 'missing' }, query: {} }, missing, (error) => { forwarded = error; });
  assert.equal(forwarded?.status, 404);
});
