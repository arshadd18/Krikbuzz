import test from 'node:test';
import assert from 'node:assert/strict';
import { createPersistDelivery } from '../src/simulator/persist-delivery.js';

function setup({ balls = [], innings = null, failAt = null, status = 'LIVE', sequence = 1, generated = { batter: 'A', bowler: 'B', type: 'NORMAL', batterRuns: 4 }, wicketLimit = 10, onPersisted = () => {} } = {}) {
  const calls = [];
  const state = {
    balls: [...balls],
    match: { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status, nextBallSeq: sequence },
    innings: innings ?? [{ id: 'inn-1', matchId: 'demo', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS' }],
  };
  let lockTail = Promise.resolve();
  let nextInningsId = state.innings.length + 1;
  const transaction = {
    async $queryRaw(_query, matchId) {
      calls.push(['match.lock', matchId]);
      let release;
      const previous = lockTail;
      lockTail = new Promise((resolve) => { release = resolve; });
      await previous;
      this.releaseLock = release;
      this.before = structuredClone(state);
      return matchId === state.match.id ? [{ id: matchId }] : [];
    },
    match: {
      async findUnique() { calls.push('match.read'); return { ...state.match }; },
      async updateMany(query) {
        calls.push(['sequence.claim', query]);
        if (failAt === 'claim') throw new Error('claim failed');
        if (query.where.nextBallSeq !== state.match.nextBallSeq || query.where.status !== state.match.status) return { count: 0 };
        state.match.nextBallSeq += query.data.nextBallSeq.increment;
        return { count: 1 };
      },
    },
    innings: {
      async findFirst(query) {
        calls.push(['innings.read', query]);
        const found = state.innings.filter((row) => row.matchId === query.where.matchId && (!query.where.status || row.status === query.where.status))
          .sort((left, right) => right.inningsNumber - left.inningsNumber)[0];
        return found ? { ...found } : null;
      },
      async update(query) {
        calls.push(['innings.update', query]);
        const row = state.innings.find((item) => item.id === query.where.id);
        Object.assign(row, query.data);
      },
      async create(query) {
        calls.push(['innings.create', query]);
        if (state.innings.some((row) => row.matchId === query.data.matchId && row.inningsNumber === query.data.inningsNumber)) {
          const error = new Error('Unique innings number');
          error.code = 'P2002';
          throw error;
        }
        const row = { id: `inn-${nextInningsId++}`, ...query.data };
        state.innings.push(row);
        return { ...row };
      },
    },
    ball: {
      async findMany(query) { calls.push(['balls.read', query]); return state.balls.filter((ball) => ball.inningsId === query.where.inningsId).sort((a, b) => a.seq - b.seq); },
      async create(query) { calls.push(['ball.create', query]); if (failAt === 'create') throw new Error('insert failed'); state.balls.push(query.data); return query.data; },
    },
  };
  const database = {
    async $transaction(callback) {
      try {
        const result = await callback(transaction);
        calls.push('transaction.committed');
        return result;
      }
      catch (error) {
        if (transaction.before) {
          Object.assign(state, transaction.before);
          transaction.before = null;
        }
        throw error;
      } finally {
        transaction.releaseLock?.();
        transaction.releaseLock = null;
      }
    },
  };
  return { calls, state, persist: createPersistDelivery(database, { generateDelivery: () => generated, wicketLimit, onPersisted }) };
}

function persistedBall(overrides = {}) {
  return { inningsId: 'inn-1', seq: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1, batter: 'A', bowler: 'B', batterRuns: 2, wideRuns: 0, noBallRuns: 0, byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 2, isLegal: true, isWicket: false, wicketType: null, dismissedBatter: null, ...overrides };
}

test('persists computed delivery fields and claims sequence in one transaction', async () => {
  const { calls, state, persist } = setup();
  const result = await persist();
  assert.equal(result.seq, 1);
  assert.equal(result.totalRuns, 4);
  assert.equal(result.overNumber, 1);
  assert.equal(result.deliveryNumber, 1);
  assert.equal(result.legalBallNumber, 1);
  assert.equal(state.match.nextBallSeq, 2);
  assert.deepEqual(calls.find((call) => Array.isArray(call) && call[0] === 'sequence.claim')[1], {
    where: { id: 'demo', status: 'LIVE', nextBallSeq: 1 }, data: { nextBallSeq: { increment: 1 } },
  });
});

test('notifies live-feed listeners only after the delivery transaction commits', async () => {
  const { calls, persist } = setup({ onPersisted: (ball) => calls.push(['broadcast', ball.seq]) });
  await persist();
  assert.ok(calls.indexOf('transaction.committed') < calls.findIndex((call) => Array.isArray(call) && call[0] === 'broadcast'));
});

test('empty innings starts at first legal delivery position', async () => {
  const { persist } = setup({ generated: { batter: 'A', bowler: 'B', type: 'WIDE', extrasRuns: 1 } });
  const result = await persist();
  assert.equal(result.seq, 1);
  assert.equal(result.overNumber, 1);
  assert.equal(result.deliveryNumber, 1);
  assert.equal(result.legalBallNumber, null);
});

test('existing balls are reconstructed before the next delivery', async () => {
  const { persist } = setup({ balls: [persistedBall({ seq: 1, deliveryNumber: 1 }), persistedBall({ seq: 2, deliveryNumber: 2, legalBallNumber: null, isLegal: false, wideRuns: 1, batterRuns: 0, totalRuns: 1 })], sequence: 3 });
  const result = await persist();
  assert.equal(result.seq, 3);
  assert.equal(result.overNumber, 1);
  assert.equal(result.deliveryNumber, 3);
  assert.equal(result.legalBallNumber, 2);
});

test('loads persisted balls by match-wide sequence so delivery numbers can reset each over', async () => {
  const rows = [
    persistedBall({ seq: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 }),
    persistedBall({ seq: 2, overNumber: 1, deliveryNumber: 2, legalBallNumber: 2 }),
    persistedBall({ seq: 3, overNumber: 1, deliveryNumber: 3, legalBallNumber: null, isLegal: false, wideRuns: 1, batterRuns: 0, totalRuns: 1 }),
    persistedBall({ seq: 4, overNumber: 1, deliveryNumber: 4, legalBallNumber: 3 }),
    persistedBall({ seq: 5, overNumber: 1, deliveryNumber: 5, legalBallNumber: 4 }),
    persistedBall({ seq: 6, overNumber: 1, deliveryNumber: 6, legalBallNumber: 5 }),
    persistedBall({ seq: 7, overNumber: 1, deliveryNumber: 7, legalBallNumber: 6 }),
    persistedBall({ seq: 8, overNumber: 2, deliveryNumber: 1, legalBallNumber: null, isLegal: false, wideRuns: 1, batterRuns: 0, totalRuns: 1 }),
  ];
  const { calls, persist } = setup({ balls: rows, sequence: 9 });

  const result = await persist();

  assert.deepEqual(calls.find((call) => Array.isArray(call) && call[0] === 'balls.read')[1].orderBy, { seq: 'asc' });
  assert.equal(result.seq, 9);
  assert.equal(result.overNumber, 2);
  assert.equal(result.deliveryNumber, 2);
  assert.equal(result.legalBallNumber, 7);
});

test('transaction failure rolls back sequence and ball insertion', async () => {
  let broadcastCount = 0;
  const { state, persist } = setup({ failAt: 'create', onPersisted: () => { broadcastCount += 1; } });
  await assert.rejects(persist(), /insert failed/);
  assert.equal(state.match.nextBallSeq, 1);
  assert.equal(state.balls.length, 0);
  assert.equal(broadcastCount, 0);
});

test('completing the first innings creates the second innings without delivering into the completed one', async () => {
  const { state, persist } = setup({
    wicketLimit: 1,
    generated: { batter: 'A', bowler: 'B', batterRuns: 0, isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'A' },
  });

  const firstBall = await persist();

  assert.equal(firstBall.inningsId, 'inn-1');
  assert.equal(state.innings[0].status, 'COMPLETED');
  assert.deepEqual(state.innings[1], {
    id: 'inn-2', matchId: 'demo', inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', status: 'IN_PROGRESS',
  });
  assert.equal(state.match.status, 'LIVE');
});

test('second innings completion creates the third innings and alternates teams', async () => {
  const { state, persist } = setup({
    wicketLimit: 1,
    innings: [
      { id: 'inn-1', matchId: 'demo', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'COMPLETED' },
      { id: 'inn-2', matchId: 'demo', inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', status: 'IN_PROGRESS' },
    ],
    generated: { batter: 'A', bowler: 'B', batterRuns: 0, isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'A' },
  });

  const secondInningsBall = await persist();

  assert.equal(secondInningsBall.inningsId, 'inn-2');
  assert.equal(state.innings[1].status, 'COMPLETED');
  assert.deepEqual(state.innings[2], {
    id: 'inn-3', matchId: 'demo', inningsNumber: 3, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS',
  });
});

test('restart advances completed history while preserving old innings, balls, and global sequence', async () => {
  const historicalBall = persistedBall({ seq: 7, inningsId: 'inn-1', isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'A' });
  const completedInnings = { id: 'inn-1', matchId: 'demo', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'COMPLETED' };
  const { state, persist } = setup({ balls: [historicalBall], innings: [completedInnings], sequence: 8 });

  const nextBall = await persist();

  assert.equal(nextBall.seq, 8);
  assert.equal(nextBall.inningsId, 'inn-2');
  assert.equal(state.match.nextBallSeq, 9);
  assert.deepEqual(state.innings[0], completedInnings);
  assert.deepEqual(state.balls[0], historicalBall);
  assert.equal(state.innings.filter((row) => row.status === 'IN_PROGRESS').length, 1);
});

test('concurrent ticks serialize progression and retain one active innings with monotonic sequences', async () => {
  const { state, persist } = setup({
    innings: [{ id: 'inn-1', matchId: 'demo', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'COMPLETED' }],
    sequence: 22,
  });

  const results = await Promise.all([persist(), persist()]);

  assert.deepEqual(results.map((ball) => ball.seq), [22, 23]);
  assert.equal(new Set(results.map((ball) => ball.inningsId)).size, 1);
  assert.equal(state.innings.filter((row) => row.status === 'IN_PROGRESS').length, 1);
  assert.deepEqual(state.innings.map((row) => row.inningsNumber), [1, 2]);
  assert.equal(state.match.nextBallSeq, 24);
});
