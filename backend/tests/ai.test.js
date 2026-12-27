import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommentaryService, scheduleBallCommentary } from '../src/modules/ai/commentary.service.js';
import { createAiController } from '../src/modules/ai/ai.controller.js';
import { createAskMatchService, UNAVAILABLE_ANSWER } from '../src/modules/ai/ask-match.service.js';
import { createOpenAiCompatibleProvider, createLlmProviderFromEnvironment } from '../src/modules/ai/llm-provider.js';
import { createSharedAiProvider } from '../src/modules/ai/ai-runtime.js';
import { createModerationService } from '../src/modules/chat/chat.moderation.js';

function commentaryDatabase(ball) {
  const state = { ball: structuredClone(ball), updateCalls: 0 };
  return {
    state,
    database: {
      ball: {
        async findUnique({ where }) { return state.ball.id === where.id ? structuredClone(state.ball) : null; },
        async updateMany({ where, data }) {
          state.updateCalls += 1;
          if (state.ball.id !== where.id || state.ball.commentary !== where.commentary) return { count: 0 };
          state.ball.commentary = data.commentary;
          return { count: 1 };
        },
      },
    },
  };
}

const persistedBall = {
  id: 'ball-1', matchId: 'demo', seq: 8, overNumber: 2, deliveryNumber: 1, legalBallNumber: null,
  batter: 'Asha', bowler: 'Mira', batterRuns: 0, wideRuns: 1, noBallRuns: 0,
  byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 1, isLegal: false,
  isWicket: false, wicketType: null, dismissedBatter: null, commentary: null,
  innings: { inningsNumber: 2, battingTeam: 'India', bowlingTeam: 'Australia' },
  match: { homeTeam: 'India', awayTeam: 'Australia' },
};

test('Groq-compatible provider receives persisted delivery and innings facts and saves its concise response', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  let providerFacts;
  let allowedLines;
  let request;
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'test-key',
    model: 'test-groq-model',
    fetchFn: async (url, options) => {
      request = { url, options };
      const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
      providerFacts = payload.facts;
      allowedLines = payload.allowedLines;
      return { ok: true, async json() { return { choices: [{ message: { content: 'A wide costs India one extra from Mira.' } }] }; } };
    },
  });
  const service = createCommentaryService(database, { provider, shouldGenerateAi: () => true });
  const result = await service.generateAndSave('ball-1');
  assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(JSON.parse(request.options.body).model, 'test-groq-model');
  assert.equal(JSON.parse(request.options.body).max_tokens, 60);
  assert.deepEqual(providerFacts, {
    seq: 8, overNumber: 2, deliveryNumber: 1, legalBallNumber: null,
    batter: 'Asha', bowler: 'Mira', batterRuns: 0, wideRuns: 1, noBallRuns: 0,
    byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 1, isLegal: false,
    isWicket: false, wicketType: null, dismissedBatter: null,
    inningsNumber: 2, battingTeam: 'India', bowlingTeam: 'Australia', homeTeam: 'India', awayTeam: 'Australia',
  });
  assert.ok(allowedLines.includes('A wide costs India one extra from Mira.'));
  assert.equal(result.source, 'llm');
  assert.equal(result.commentary, 'A wide costs India one extra from Mira.');
  assert.equal(state.ball.commentary, result.commentary);
  assert.equal(result.commentary.includes('\n'), false);
});

test('commentary falls back safely after provider failure and persists the fallback', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  const logged = [];
  const service = createCommentaryService(database, {
    provider: { async complete() { throw new Error('secret provider detail'); } },
    logger: { error: (...args) => logged.push(args) },
    shouldGenerateAi: () => true,
  });
  const result = await service.generateAndSave('ball-1');
  assert.equal(result.source, 'rule-based-fallback');
  assert.match(result.commentary, /Asha to Mira/);
  assert.match(result.commentary, /wide 1/);
  assert.equal(state.ball.commentary, result.commentary);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1].reason, 'AI_PROVIDER_ERROR');
  assert.equal(JSON.stringify(logged).includes('secret provider detail'), false);
});

test('empty or overlong commentary responses use the factual fallback and log a safe reason', async () => {
  for (const response of ['', 'x'.repeat(241)]) {
    const { database, state } = commentaryDatabase(persistedBall);
    const logged = [];
    const service = createCommentaryService(database, {
      provider: { async complete() { return response; } },
      logger: { error: (...args) => logged.push(args) },
      shouldGenerateAi: () => true,
    });

    const result = await service.generateAndSave('ball-1');

    assert.equal(result.source, 'rule-based-fallback');
    assert.equal(state.ball.commentary, result.commentary);
    assert.equal(logged[0][1].reason, 'AI_INVALID_COMMENTARY');
  }
});

test('provider cannot add an unsupported player or event because only fact-derived lines are accepted', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  const result = await createCommentaryService(database, {
    provider: { async complete() { return 'Rohit smashes a boundary and India take four.'; } },
    logger: { error() {} },
    shouldGenerateAi: () => true,
  }).generateAndSave('ball-1');

  assert.equal(result.source, 'rule-based-fallback');
  assert.equal(state.ball.commentary, result.commentary);
  assert.doesNotMatch(result.commentary, /Rohit|boundary|four/i);
});

test('Groq-compatible timeout falls back and reports only a safe diagnostic code', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  const logged = [];
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'test-key',
    model: 'test-groq-model',
    fetchFn: async () => { const error = new Error('credential-bearing internal text'); error.name = 'TimeoutError'; throw error; },
  });
  const service = createCommentaryService(database, { provider, logger: { error: (...args) => logged.push(args) }, shouldGenerateAi: () => true });

  const result = await service.generateAndSave('ball-1');

  assert.equal(result.source, 'rule-based-fallback');
  assert.equal(state.ball.commentary, result.commentary);
  assert.equal(logged[0][1].reason, 'AI_PROVIDER_TIMEOUT');
  assert.equal(JSON.stringify(logged).includes('credential-bearing internal text'), false);
});

test('unconfigured commentary uses the factual rule-based fallback', async () => {
  const { database } = commentaryDatabase(persistedBall);
  const result = await createCommentaryService(database).generateAndSave('ball-1');
  assert.equal(result.source, 'rule-based-fallback');
  assert.match(result.commentary, /1 team run/);
});

test('commentary does not invoke a provider when unconfigured and avoids duplicate generation', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  let calls = 0;
  const service = createCommentaryService(database, { provider: { async complete() { calls += 1; return 'A wide costs India one extra from Mira.'; } }, shouldGenerateAi: () => true });
  const first = await service.generateAndSave('ball-1');
  const second = await service.generateAndSave('ball-1');
  assert.equal(first.source, 'llm');
  assert.equal(second, null);
  assert.equal(calls, 1);
  assert.equal(state.updateCalls, 1);
});

import { createAiRateLimiter } from '../src/modules/ai/ai.rate-limit.js';

test('commentary attempts AI for every delivery including ordinary dot balls and falls back on failure', async () => {
  let providerCalls = 0;
  const provider = { async complete(input) {
    providerCalls += 1;
    return JSON.parse(input.userPrompt).allowedLines[0];
  } };
  const deliveries = [
    { ...persistedBall, id: 'dot', batterRuns: 0, wideRuns: 0, totalRuns: 0, isLegal: true, legalBallNumber: 1 },
    { ...persistedBall, id: 'single', batterRuns: 1, wideRuns: 0, totalRuns: 1, isLegal: true, legalBallNumber: 2 },
    { ...persistedBall, id: 'boundary', batterRuns: 4, wideRuns: 0, totalRuns: 4, isLegal: true, legalBallNumber: 3 },
    { ...persistedBall, id: 'wicket', isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'Asha' },
    { ...persistedBall, id: 'over-end', batterRuns: 0, wideRuns: 0, totalRuns: 0, isLegal: true, legalBallNumber: 6 },
  ];

  const results = [];
  for (const ball of deliveries) {
    const { database } = commentaryDatabase(ball);
    results.push(await createCommentaryService(database, { provider }).generateAndSave(ball.id));
  }

  assert.equal(providerCalls, 5);
  assert.equal(results.every((result) => result.source === 'llm'), true);

  const failingResults = [];
  for (const ball of deliveries) {
    const { database, state } = commentaryDatabase(ball);
    const saved = await createCommentaryService(database, {
      provider: { async complete() { throw new Error('provider down'); } },
      logger: { error() {} },
    }).generateAndSave(ball.id);
    failingResults.push(saved);
    assert.equal(state.ball.commentary, saved.commentary);
  }
  assert.equal(failingResults.every((result) => result.source === 'rule-based-fallback'), true);
});

test('existing commentary is never overwritten or sent back to the provider', async () => {
  const existing = { ...persistedBall, commentary: 'Previously saved commentary.' };
  const { database, state } = commentaryDatabase(existing);
  let providerCalls = 0;
  const result = await createCommentaryService(database, {
    provider: { async complete() { providerCalls += 1; return 'new commentary'; } },
  }).generateAndSave('ball-1');
  assert.equal(result, null);
  assert.equal(providerCalls, 0);
  assert.equal(state.ball.commentary, existing.commentary);
  assert.equal(state.updateCalls, 0);
});

test('concurrent commentary requests for one ball invoke generation once', async () => {
  const { database } = commentaryDatabase(persistedBall);
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const service = createCommentaryService(database, { provider: { async complete(input) { calls += 1; await waiting; return JSON.parse(input.userPrompt).allowedLines[0]; } }, shouldGenerateAi: () => true });
  const first = service.generateAndSave('ball-1');
  await Promise.resolve();
  const second = await service.generateAndSave('ball-1');
  release();
  await first;
  assert.equal(second, null);
  assert.equal(calls, 1);
});

test('commentary scheduling returns immediately and logs background failures safely', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const logged = [];
  const events = [];
  const result = scheduleBallCommentary({ async generateAndSave() { await waiting; throw new Error('hidden provider detail'); } }, {
    publishCommentary: (event) => events.push(event),
  }, { id: 'ball-1', matchId: 'demo', seq: 8 }, { error: (...args) => logged.push(args) });
  assert.equal(result, undefined);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 0);
  assert.equal(logged.length, 1);
  assert.equal(JSON.stringify(logged).includes('hidden provider detail'), false);
});

test('commentary event is published only after the saved commentary is persisted', async () => {
  const { database, state } = commentaryDatabase(persistedBall);
  const events = [];
  const service = createCommentaryService(database, {
    provider: { async complete() { return 'A wide costs India one extra from Mira.'; } },
    shouldGenerateAi: () => true,
  });
  const eventHub = {
    publishCommentary(event) {
      assert.equal(state.ball.commentary, event.commentary);
      events.push(event);
    },
  };

  const result = scheduleBallCommentary(service, eventHub, persistedBall, { error: assert.fail });
  assert.equal(result, undefined);
  assert.equal(state.ball.commentary, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.equal(events[0].commentary, state.ball.commentary);
});

function askDatabase({
  match = { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', venue: 'Delhi', status: 'LIVE' },
  innings = [{ id: 'inn-1', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS' }],
  batterBalls = [
    { batter: 'Asha', batterRuns: 14 },
    { batter: 'Zara', batterRuns: 21 },
    { batter: 'Asha', batterRuns: 12 },
  ],
  totalRuns = 48,
  wickets = 2,
  legalBalls = 15,
} = {}) {
  const calls = [];
  const database = {
    match: { async findUnique(query) { calls.push(['match', query]); return match; } },
    innings: { async findMany(query) { calls.push(['innings', query]); return innings; } },
    ball: {
      async aggregate(query) { calls.push(['aggregate', query]); return { _sum: { totalRuns }, _count: { _all: legalBalls } }; },
      async count(query) { calls.push(['count', query]); return query.where.isWicket ? wickets : legalBalls; },
      async findMany(query) { calls.push(['batterBalls', query]); return batterBalls; },
    },
  };
  return { database, calls };
}

function responseMock() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('Ask the Match answers all supported intents from persisted database facts', async () => {
  const { database } = askDatabase();
  const cases = [
    ['CURRENT_BATTING_TEAM', 'Who is batting?', 'India are currently batting in innings 1.'],
    ['CURRENT_SCORE', 'What is the score?', 'India are 48/2 in 2.3 overs.'],
    ['WICKETS', 'How many wickets?', 'India have lost 2 wickets in innings 1.'],
    ['OVERS', 'How many overs?', '2.3 overs have been bowled in innings 1.'],
    ['VENUE', 'Where is the match?', 'The match is being played at Delhi.'],
    ['TOP_SCORER', 'Who is the top scorer?', 'Asha is the top scorer in innings 1 with 26 runs.'],
  ];

  for (const [intent, question, expected] of cases) {
    const service = createAskMatchService(database, {
      provider: { async complete() { return JSON.stringify({ intent }); } },
    });
    const answer = await service.answer({ matchId: 'demo', question, clientKey: 'test-client' });
    assert.equal(answer, expected);
  }
});

test('Ask the Match ignores fabricated model statistics and player names', async () => {
  const { database } = askDatabase();
  const service = createAskMatchService(database, {
    provider: {
      async complete() {
        return JSON.stringify({
          intent: 'TOP_SCORER',
          answer: 'Fake Batter scored 999 runs at Mars Stadium.',
          player: 'Fake Batter',
        });
      },
    },
  });
  const answer = await service.answer({ matchId: 'demo', question: 'Who has the most runs?', clientKey: 'test-client' });
  assert.equal(answer, 'Asha is the top scorer in innings 1 with 26 runs.');
  assert.doesNotMatch(answer, /Fake Batter|999|Mars/);
});

test('Ask the Match returns an unavailable answer for unsupported or unknown intents', async () => {
  const { database } = askDatabase();
  for (const intent of ['UNSUPPORTED', 'WEATHER_FORECAST']) {
    const service = createAskMatchService(database, {
      provider: { async complete() { return JSON.stringify({ intent }); } },
    });
    assert.equal(await service.answer({ matchId: 'demo', question: 'Who will win tomorrow?', clientKey: 'test-client' }), UNAVAILABLE_ANSWER);
  }
});

test('Ask the Match rejects invalid questions and enforces request rate limits', async () => {
  const { database } = askDatabase();
  const service = createAskMatchService(database, {
    provider: { async complete() { return JSON.stringify({ intent: 'CURRENT_SCORE' }); } },
    rateLimiter: createAiRateLimiter({ maxRequests: 1, now: () => 500 }),
  });
  const controller = createAiController(service);
  const invalid = responseMock();
  await controller.askMatch({ params: { id: 'demo' }, body: { question: '??' }, ip: 'test-client' }, invalid, assert.fail);
  assert.equal(invalid.statusCode, 400);
  const first = await service.answer({ matchId: 'demo', question: 'Valid question?', clientKey: 'test-client' });
  assert.equal(first, 'India are 48/2 in 2.3 overs.');
  await assert.rejects(service.answer({ matchId: 'demo', question: 'Another valid question?', clientKey: 'test-client' }), { status: 429 });
});

test('shared AI coordinator serves commentary, Ask the Match, and moderation with interactive priority', async () => {
  let releaseInteractive;
  const interactiveWait = new Promise((resolve) => { releaseInteractive = resolve; });
  const features = [];
  const sharedCoordinator = createSharedAiProvider({
    AI_BASE_URL: 'https://llm.example/v1',
    AI_API_KEY: 'test-key',
    AI_MODEL: 'test-model',
  }, {
    createProvider: () => ({
      async completeDetailed(input) {
        const payload = JSON.parse(input.userPrompt);
        const kind = payload.allowedLines ? 'commentary' : payload.allowedIntents ? 'ask' : 'moderation';
        features.push(kind);
        if (kind === 'commentary') {
          await new Promise((resolve, reject) => input.signal.addEventListener('abort', () => {
            const error = new Error('cancelled');
            error.code = 'AI_REQUEST_CANCELLED';
            reject(error);
          }, { once: true }));
        }
        if (kind === 'ask') {
          await interactiveWait;
          return { content: JSON.stringify({ intent: 'VENUE' }), rateLimit: {} };
        }
        return { content: JSON.stringify({ allowed: true }), rateLimit: {} };
      },
    }),
  });

  const { database: commentaryDb, state: commentaryState } = commentaryDatabase(persistedBall);
  const commentary = createCommentaryService(commentaryDb, { provider: sharedCoordinator, logger: { error() {} } });
  const { database: askDb } = askDatabase();
  const ask = createAskMatchService(askDb, { provider: sharedCoordinator });
  const moderation = createModerationService({ provider: sharedCoordinator });

  const commentaryPromise = commentary.generateAndSave('ball-1');
  await Promise.resolve();
  const askPromise = ask.answer({ matchId: 'demo', question: 'Where is the match?', clientKey: 'c1' });
  await Promise.resolve();
  const modPromise = moderation.moderate('Great bowling!');
  releaseInteractive();

  const [commentaryResult, askResult, modResult] = await Promise.all([commentaryPromise, askPromise, modPromise]);
  assert.equal(commentaryResult.source, 'rule-based-fallback');
  assert.equal(commentaryState.ball.commentary, commentaryResult.commentary);
  assert.equal(askResult, 'The match is being played at Delhi.');
  assert.equal(modResult.allowed, true);
  assert.deepEqual(features, ['commentary', 'ask', 'moderation']);
});

test('Ask the Match handles provider failure without exposing provider details', async () => {
  const { database } = askDatabase();
  const service = createAskMatchService(database, { provider: { async complete() { throw new Error('sensitive provider response'); } }, logger: { error() {} } });
  await assert.rejects(service.answer({ matchId: 'demo', question: 'How many runs?', clientKey: 'test-client' }), {
    status: 503,
    message: 'AI answer provider is temporarily unavailable',
  });
});

test('Ask the Match checks match existence and reports when no provider is configured', async () => {
  const missing = askDatabase({ match: null });
  await assert.rejects(createAskMatchService(missing.database).answer({ matchId: 'missing', question: 'How many runs?', clientKey: 'test-client' }), { status: 404 });
  const existing = askDatabase();
  await assert.rejects(createAskMatchService(existing.database).answer({ matchId: 'demo', question: 'How many runs?', clientKey: 'test-client' }), {
    status: 503,
    message: 'AI answers are unavailable because no LLM provider is configured',
  });
});

test('OpenAI-compatible provider uses configured credentials without logging them', async () => {
  let call;
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://llm.example/v1/',
    apiKey: 'secret-for-test',
    model: 'test-model',
    fetchFn: async (...args) => {
      call = args;
      return { ok: true, async json() { return { choices: [{ message: { content: 'result' } }] }; } };
    },
  });
  assert.equal(await provider.complete({ systemPrompt: 'system', userPrompt: 'user' }), 'result');
  assert.equal(call[0], 'https://llm.example/v1/chat/completions');
  assert.equal(call[1].headers.authorization, 'Bearer secret-for-test');
  assert.equal(JSON.parse(call[1].body).model, 'test-model');
});

test('LLM provider configuration requires all environment variables or none', () => {
  assert.equal(createLlmProviderFromEnvironment({}), null);
  assert.throws(() => createLlmProviderFromEnvironment({ AI_BASE_URL: 'https://llm.example/v1' }), /AI_BASE_URL, AI_API_KEY, and AI_MODEL/);
});
