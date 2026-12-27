import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchesController } from '../src/modules/matches/matches.controller.js';
import { createMatchesService } from '../src/modules/matches/matches.service.js';

function setup({ matches = [], match = { id: 'demo' }, balls = [] } = {}) {
  const calls = {};
  const database = {
    match: {
      findMany: async (query) => { calls.matchList = query; return matches; },
      findUnique: async (query) => { calls.matchLookup = query; return match; },
    },
      ball: {
        findMany: async (query) => {
          calls.ballList = query;
          return balls.map(({ inningsNumber, ...ball }) => ({ ...ball, innings: { inningsNumber } }));
        },
      },
  };
  const controller = createMatchesController(createMatchesService(database));
  const response = { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  return { calls, controller, response };
}

test('GET matches returns available matches', async () => {
  const matches = [{ id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status: 'LIVE' }];
  const { controller, response } = setup({ matches });
  await controller.getMatches({}, response, assert.fail);
  assert.deepEqual(response.body, { matches });
});

test('GET matches returns an empty array', async () => {
  const { controller, response } = setup();
  await controller.getMatches({}, response, assert.fail);
  assert.deepEqual(response.body, { matches: [] });
});

test('balls query uses seq greater than since in ascending order', async () => {
  const balls = [{ seq: 5, inningsNumber: 1 }, { seq: 6, inningsNumber: 1 }];
  const { calls, controller, response } = setup({ balls });
  await controller.getMatchBalls({ params: { id: 'demo' }, query: { since: '4' } }, response, assert.fail);
  assert.deepEqual(calls.ballList.where, { matchId: 'demo', seq: { gt: 4 } });
  assert.deepEqual(calls.ballList.orderBy, { seq: 'asc' });
  assert.deepEqual(calls.ballList.include, { innings: { select: { inningsNumber: true } } });
  assert.deepEqual(response.body, { balls });
});

test('balls from multiple innings return the innings number from each related innings record', async () => {
  const balls = [
    { seq: 8, inningsNumber: 1 },
    { seq: 9, inningsNumber: 2 },
  ];
  const { controller, response } = setup({ balls });

  await controller.getMatchBalls({ params: { id: 'demo' }, query: { since: '7' } }, response, assert.fail);

  assert.deepEqual(response.body, { balls });
});

test('balls query defaults since to zero', async () => {
  const { calls, controller, response } = setup();
  await controller.getMatchBalls({ params: { id: 'demo' }, query: {} }, response, assert.fail);
  assert.deepEqual(calls.ballList.where.seq, { gt: 0 });
});

test('invalid since is forwarded as validation error', async () => {
  const { calls, controller, response } = setup();
  let forwarded;
  await controller.getMatchBalls({ params: { id: 'demo' }, query: { since: '-1' } }, response, (error) => { forwarded = error; });
  assert.equal(forwarded?.name, 'ZodError');
  assert.equal(calls.ballList, undefined);
});

test('unknown match returns 404 without querying balls', async () => {
  const { calls, controller, response } = setup({ match: null });
  await controller.getMatchBalls({ params: { id: 'missing' }, query: {} }, response, assert.fail);
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.body, { error: 'Match not found' });
  assert.equal(calls.ballList, undefined);
});

test('scoreboard summarizes persisted innings and latest recorded participants', async () => {
  const database = {
    match: { async findUnique() { return { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status: 'LIVE' }; } },
    innings: { async findMany() { return [{ id: 'inn-1', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS' }]; } },
    ball: {
      async aggregate() { return { _sum: { totalRuns: 57 } }; },
      async count({ where }) { return where.isWicket ? 2 : 38; },
      async findFirst() { return { id: 'ball-38', seq: 38, batter: 'Batter A', bowler: 'Bowler B' }; },
    },
  };
  const controller = createMatchesController(createMatchesService(database));
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await controller.getMatchScoreboard({ params: { id: 'demo' } }, response, assert.fail);
  assert.equal(response.body.innings[0].totalRuns, 57);
  assert.equal(response.body.innings[0].wickets, 2);
  assert.equal(response.body.innings[0].overs, '6.2');
  assert.equal(response.body.innings[0].runRate, 9);
  assert.equal(response.body.innings[0].latestBall.batter, 'Batter A');
});

test('scoreboard run rate uses partial legal overs per innings and returns zero with no legal balls', async () => {
  const inningsRows = [
    { id: 'ten-overs', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'COMPLETED' },
    { id: 'partial-over', inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', status: 'COMPLETED' },
    { id: 'no-balls', inningsNumber: 3, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS' },
  ];
  const totalsById = new Map([['ten-overs', 60], ['partial-over', 30], ['no-balls', 0]]);
  const legalBallsById = new Map([['ten-overs', 60], ['partial-over', 15], ['no-balls', 0]]);
  const database = {
    match: { async findUnique() { return { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status: 'LIVE' }; } },
    innings: { async findMany() { return inningsRows; } },
    ball: {
      async aggregate({ where }) { return { _sum: { totalRuns: totalsById.get(where.inningsId) } }; },
      async count({ where }) { return where.isLegal ? legalBallsById.get(where.inningsId) : 0; },
      async findFirst() { return null; },
    },
  };
  const scoreboard = await createMatchesService(database).getScoreboard('demo');

  assert.deepEqual(scoreboard.innings.map((row) => row.runRate), [6, 12, 0]);
  assert.deepEqual(scoreboard.innings.map((row) => row.overs), ['10.0', '2.3', '0.0']);
});
