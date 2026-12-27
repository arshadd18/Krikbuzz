import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDemoMatch } from '../src/simulator/demo-match.js';

function makeDatabase({ existingMatch = null, existingInnings = null } = {}) {
  const calls = [];
  let match = existingMatch;
  let innings = existingInnings;
  const database = {
    match: {
      async upsert(input) {
        calls.push(['match.upsert', input]);
        if (!match) match = { ...input.create };
        return match;
      },
    },
    innings: {
      async upsert(input) {
        calls.push(['innings.upsert', input]);
        if (!innings) innings = { id: 'inn-1', ...input.create };
        return innings;
      },
    },
  };
  return { calls, database, getMatch: () => match, getInnings: () => innings };
}

test('initialization creates the demo match and first innings when absent', async () => {
  const fake = makeDatabase();
  await ensureDemoMatch(fake.database);
  assert.deepEqual(fake.getMatch(), { id: 'demo', homeTeam: 'India', awayTeam: 'Australia', status: 'LIVE' });
  assert.deepEqual(fake.getInnings(), { id: 'inn-1', matchId: 'demo', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', status: 'IN_PROGRESS' });
  assert.deepEqual(fake.calls[1][1].where, { matchId_inningsNumber: { matchId: 'demo', inningsNumber: 1 } });
});

test('repeated initialization does not overwrite match, innings, balls, or sequence', async () => {
  const existingMatch = { id: 'demo', homeTeam: 'Custom home', awayTeam: 'Custom away', status: 'COMPLETED', nextBallSeq: 19, balls: [{ seq: 18 }] };
  const existingInnings = { id: 'inn-existing', matchId: 'demo', inningsNumber: 1, battingTeam: 'Australia', bowlingTeam: 'India', status: 'COMPLETED', balls: [{ seq: 18 }] };
  const fake = makeDatabase({ existingMatch, existingInnings });
  await ensureDemoMatch(fake.database);
  await ensureDemoMatch(fake.database);
  assert.deepEqual(fake.getMatch(), existingMatch);
  assert.deepEqual(fake.getInnings(), existingInnings);
  assert.deepEqual(fake.calls.map(([method, call]) => [method, call.update]), [
    ['match.upsert', {}], ['innings.upsert', {}], ['match.upsert', {}], ['innings.upsert', {}],
  ]);
});

test('database errors propagate to caller', async () => {
  const expected = new Error('database unavailable');
  const database = { match: { upsert: async () => { throw expected; } } };
  await assert.rejects(ensureDemoMatch(database), (error) => error === expected);
});
