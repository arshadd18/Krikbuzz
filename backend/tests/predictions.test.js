import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthenticate } from '../src/middleware/auth.middleware.js';
import { createPredictionsController } from '../src/modules/predictions/predictions.controller.js';
import { createPredictionsService } from '../src/modules/predictions/predictions.service.js';

function createDatabase({ matchExists = true, innings = [{ id: 'innings-1', matchId: 'demo', inningsNumber: 1, status: 'IN_PROGRESS' }], balls = [], users = [{ id: 'fan-1', name: 'Asha', role: 'FAN' }], predictions = [] } = {}) {
  const state = {
    matchExists,
    innings: structuredClone(innings),
    balls: structuredClone(balls),
    users: structuredClone(users),
    predictions: structuredClone(predictions),
    nextId: 1,
  };
  const transaction = {
    async $queryRaw(_strings, matchId) { return state.matchExists && matchId === 'demo' ? [{ id: matchId }] : []; },
    innings: {
      async findUnique({ where }) {
        return state.innings.find((row) => row.matchId === where.matchId_inningsNumber.matchId && row.inningsNumber === where.matchId_inningsNumber.inningsNumber) ?? null;
      },
    },
    ball: {
      async findFirst({ where }) {
        return state.balls.find((ball) => ball.inningsId === where.inningsId && ball.overNumber === where.overNumber) ?? null;
      },
      async findMany({ where }) {
        return state.balls.filter((ball) => ball.inningsId === where.inningsId && ball.overNumber === where.overNumber).sort((left, right) => left.seq - right.seq);
      },
    },
    prediction: {
      async create({ data }) {
        if (state.predictions.some((row) => row.userId === data.userId && row.matchId === data.matchId && row.inningsNumber === data.inningsNumber && row.overNumber === data.overNumber)) {
          const error = new Error('Unique constraint failed');
          error.code = 'P2002';
          throw error;
        }
        const row = { id: `prediction-${state.nextId++}`, points: 0, actualRuns: null, actualBucket: null, scoredAt: null, ...data };
        state.predictions.push(row);
        return { id: row.id, matchId: row.matchId, inningsNumber: row.inningsNumber, overNumber: row.overNumber, bucket: row.bucket, points: row.points };
      },
      async findMany({ where, select }) {
        return state.predictions
          .filter((row) => row.matchId === where.matchId && row.inningsNumber === where.inningsNumber && row.overNumber === where.overNumber && (!('scoredAt' in where) || row.scoredAt === where.scoredAt))
          .map((row) => ({ id: row.id, bucket: row.bucket }));
      },
      async updateMany({ where, data }) {
        const row = state.predictions.find((item) => item.id === where.id && item.scoredAt === where.scoredAt);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  const database = {
    user: { async findUnique({ where }) { return state.users.find((user) => user.id === where.id) ?? null; } },
    match: { async findUnique({ where }) { return state.matchExists && where.id === 'demo' ? { id: 'demo' } : null; } },
    prediction: {
      async findMany({ where }) {
        return state.predictions.filter((row) => row.matchId === where.matchId).map((row) => ({
          userId: row.userId,
          points: row.points,
          user: { name: state.users.find((user) => user.id === row.userId)?.name ?? 'Unknown' },
        }));
      },
    },
    async $transaction(callback) { return callback(transaction); },
  };
  return { database, state };
}

function responseMock() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

async function submit({ database, body, matchId = 'demo', authorization = 'Bearer valid-token' }) {
  const service = createPredictionsService(database, { now: () => new Date('2026-01-01T00:00:00Z') });
  const controller = createPredictionsController(service);
  const authenticate = createAuthenticate(database, { readToken: (token) => { if (token !== 'valid-token') throw new Error('bad token'); return 'fan-1'; } });
  const request = { params: { id: matchId }, body, headers: authorization ? { authorization } : {} };
  const response = responseMock();
  let forwarded;
  await authenticate(request, response, (error) => { forwarded = error; });
  if (response.statusCode !== 200) return response;
  await controller.submitPrediction(request, response, (error) => { forwarded = error; });
  if (forwarded) {
    response.status(forwarded.status ?? 500).json({ error: forwarded.message });
  }
  return response;
}

test('valid prediction is tied to the authenticated user', async () => {
  const { database, state } = createDatabase();
  const response = await submit({ database, body: { innings: 1, over: 14, bucket: '6-10' } });
  assert.equal(response.statusCode, 201);
  assert.equal(state.predictions[0].userId, 'fan-1');
  assert.equal(state.predictions[0].bucket, 'SIX_TO_TEN');
  assert.equal(response.body.prediction.bucket, '6-10');
});

test('missing or invalid authentication is rejected before prediction submission', async () => {
  const { database, state } = createDatabase();
  const missing = await submit({ database, body: { innings: 1, over: 1, bucket: '0-5' }, authorization: null });
  const invalid = await submit({ database, body: { innings: 1, over: 1, bucket: '0-5' }, authorization: 'Bearer wrong' });
  assert.equal(missing.statusCode, 401);
  assert.equal(invalid.statusCode, 401);
  assert.equal(state.predictions.length, 0);
});

test('invalid bucket, innings and over values return validation errors', async () => {
  const { database, state } = createDatabase();
  for (const body of [
    { innings: 1, over: 1, bucket: '5-10' },
    { innings: 0, over: 1, bucket: '0-5' },
    { innings: 1, over: 0, bucket: '0-5' },
    { innings: 1.5, over: 1, bucket: '0-5' },
    { innings: 1, over: 1, bucket: '0-5', userId: 'attacker-selected-id' },
  ]) {
    assert.equal((await submit({ database, body })).statusCode, 400);
  }
  assert.equal(state.predictions.length, 0);
});

test('missing match or innings returns 404', async () => {
  const missingMatch = createDatabase({ matchExists: false });
  assert.equal((await submit({ database: missingMatch.database, body: { innings: 1, over: 1, bucket: '0-5' } })).statusCode, 404);
  const missingInnings = createDatabase({ innings: [] });
  assert.equal((await submit({ database: missingInnings.database, body: { innings: 2, over: 1, bucket: '0-5' } })).statusCode, 404);
});

test('duplicate prediction is rejected by the persisted unique constraint', async () => {
  const { database } = createDatabase();
  assert.equal((await submit({ database, body: { innings: 1, over: 3, bucket: '0-5' } })).statusCode, 201);
  const duplicate = await submit({ database, body: { innings: 1, over: 3, bucket: '11+' } });
  assert.equal(duplicate.statusCode, 409);
  assert.match(duplicate.body.error, /already predicted/);
});

test('prediction is locked after the first persisted delivery in its over', async () => {
  const { database } = createDatabase({ balls: [{ id: 'ball-1', inningsId: 'innings-1', overNumber: 14 }] });
  const response = await submit({ database, body: { innings: 1, over: 14, bucket: '6-10' } });
  assert.equal(response.statusCode, 409);
  assert.match(response.body.error, /locked/);
});

test('unfinished over is not scored', async () => {
  const { database, state } = createDatabase({
    balls: Array.from({ length: 5 }, (_, index) => ({ seq: index + 1, inningsId: 'innings-1', overNumber: 1, isLegal: true, totalRuns: 2 })),
    predictions: [{ id: 'p1', userId: 'fan-1', matchId: 'demo', inningsNumber: 1, overNumber: 1, bucket: 'SIX_TO_TEN', points: 0, scoredAt: null }],
  });
  const result = await createPredictionsService(database).scoreOver({ matchId: 'demo', inningsNumber: 1, overNumber: 1 });
  assert.deepEqual(result, { scored: false, scoredCount: 0 });
  assert.equal(state.predictions[0].scoredAt, null);
});

test('completed over scores exact and incorrect buckets once, including extras in totalRuns', async () => {
  const balls = Array.from({ length: 6 }, (_, index) => ({
    seq: index + 1,
    inningsId: 'innings-1',
    overNumber: 2,
    isLegal: true,
    totalRuns: index === 5 ? 4 : 1,
    batterRuns: index === 5 ? 0 : 1,
    byeRuns: index === 5 ? 4 : 0,
  }));
  const predictions = [
    { id: 'exact', userId: 'fan-1', matchId: 'demo', inningsNumber: 1, overNumber: 2, bucket: 'SIX_TO_TEN', points: 0, scoredAt: null },
    { id: 'incorrect', userId: 'fan-2', matchId: 'demo', inningsNumber: 1, overNumber: 2, bucket: 'ZERO_TO_FIVE', points: 0, scoredAt: null },
  ];
  const { database, state } = createDatabase({ balls, predictions, users: [{ id: 'fan-1', name: 'Asha' }, { id: 'fan-2', name: 'Bilal' }] });
  const service = createPredictionsService(database, { now: () => new Date('2026-01-01T00:00:00Z') });
  const first = await service.scoreOver({ matchId: 'demo', inningsNumber: 1, overNumber: 2 });
  const second = await service.scoreOver({ matchId: 'demo', inningsNumber: 1, overNumber: 2 });
  assert.equal(first.actualRuns, 9);
  assert.equal(first.actualBucket, '6-10');
  assert.equal(first.scoredCount, 2);
  assert.equal(second.scoredCount, 0);
  assert.equal(state.predictions.find((row) => row.id === 'exact').points, 10);
  assert.equal(state.predictions.find((row) => row.id === 'incorrect').points, 3);
  assert.ok(state.predictions.every((row) => row.scoredAt instanceof Date));
});

test('scores exact buckets for 10, adjacent buckets for 3, and non-adjacent buckets for 0', async () => {
  const cases = [
    { actualRuns: 5, predicted: 'ZERO_TO_FIVE', points: 10 },
    { actualRuns: 5, predicted: 'SIX_TO_TEN', points: 3 },
    { actualRuns: 5, predicted: 'ELEVEN_PLUS', points: 0 },
    { actualRuns: 6, predicted: 'ZERO_TO_FIVE', points: 3 },
    { actualRuns: 6, predicted: 'SIX_TO_TEN', points: 10 },
    { actualRuns: 6, predicted: 'ELEVEN_PLUS', points: 3 },
    { actualRuns: 11, predicted: 'ZERO_TO_FIVE', points: 0 },
    { actualRuns: 11, predicted: 'SIX_TO_TEN', points: 3 },
    { actualRuns: 11, predicted: 'ELEVEN_PLUS', points: 10 },
  ];

  for (const [index, entry] of cases.entries()) {
    const { database, state } = createDatabase({
      balls: Array.from({ length: 6 }, (_, ballIndex) => ({
        seq: ballIndex + 1,
        inningsId: 'innings-1',
        overNumber: 1,
        isLegal: true,
        totalRuns: ballIndex === 0 ? entry.actualRuns : 0,
      })),
      predictions: [{
        id: `prediction-${index}`,
        userId: 'fan-1',
        matchId: 'demo',
        inningsNumber: 1,
        overNumber: 1,
        bucket: entry.predicted,
        points: 0,
        scoredAt: null,
      }],
    });
    await createPredictionsService(database).scoreOver({ matchId: 'demo', inningsNumber: 1, overNumber: 1 });
    assert.equal(state.predictions[0].points, entry.points, `${entry.actualRuns} runs, prediction ${entry.predicted}`);
  }
});

test('innings completion scores its final partial over', async () => {
  const { database, state } = createDatabase({
    innings: [{ id: 'innings-1', matchId: 'demo', inningsNumber: 1, status: 'COMPLETED' }],
    balls: [{ seq: 1, inningsId: 'innings-1', overNumber: 1, isLegal: true, totalRuns: 3 }],
    predictions: [{ id: 'p1', userId: 'fan-1', matchId: 'demo', inningsNumber: 1, overNumber: 1, bucket: 'ZERO_TO_FIVE', points: 0, scoredAt: null }],
  });
  const result = await createPredictionsService(database).scoreOver({ matchId: 'demo', inningsNumber: 1, overNumber: 1 });
  assert.equal(result.scored, true);
  assert.equal(state.predictions[0].points, 10);
});

test('leaderboard aggregates persisted points and deterministically orders ties and zero scores', async () => {
  const { database } = createDatabase({
    users: [{ id: 'u1', name: 'Zara' }, { id: 'u2', name: 'Asha' }, { id: 'u3', name: 'Bilal' }],
    predictions: [
      { userId: 'u1', matchId: 'demo', points: 10 },
      { userId: 'u2', matchId: 'demo', points: 10 },
      { userId: 'u3', matchId: 'demo', points: 0 },
      { userId: 'u2', matchId: 'demo', points: 0 },
    ],
  });
  const leaderboard = await createPredictionsService(database).leaderboard('demo');
  assert.deepEqual(leaderboard, [
    { userId: 'u2', name: 'Asha', totalPoints: 10, rank: 1 },
    { userId: 'u1', name: 'Zara', totalPoints: 10, rank: 2 },
    { userId: 'u3', name: 'Bilal', totalPoints: 0, rank: 3 },
  ]);
});
