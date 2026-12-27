import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBallEvent, calculateRunRate, formatRunRate, rebuildInningsRows } from './live-match-state.js';

test('calculates run rate for zero legal balls and partial overs', () => {
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(3, 0), 0);
  assert.equal(calculateRunRate(30, 3), 60);
  assert.equal(formatRunRate(calculateRunRate(30, 3)), '60.00');
});

test('formats scoreboard run rates to two decimal places, including zero', () => {
  assert.equal(formatRunRate(6), '6.00');
  assert.equal(formatRunRate(12), '12.00');
  assert.equal(formatRunRate(0), '0.00');
});

function ball({ seq, inningsId = 'innings-1', isLegal = true, totalRuns = 0, isWicket = false, inningsStatus }) {
  return {
    id: `ball-${seq}`,
    seq,
    inningsId,
    isLegal,
    totalRuns,
    isWicket,
    batter: 'Batter',
    bowler: 'Bowler',
    inningsStatus,
  };
}

test('rebuilds innings totals from persisted deliveries after refresh', () => {
  const rows = rebuildInningsRows([
    { inningsId: 'innings-1', inningsNumber: 1, status: 'COMPLETED', totalRuns: 0, wickets: 0 },
  ], [ball({ seq: 1, totalRuns: 4 }), ball({ seq: 2, isLegal: false, totalRuns: 1 })]);

  assert.deepEqual(rows[0], {
    inningsId: 'innings-1',
    inningsNumber: 1,
    status: 'COMPLETED',
    totalRuns: 5,
    wickets: 0,
    legalBalls: 1,
    overs: '0.1',
    runRate: 30,
    latestBall: { id: 'ball-2', seq: 2, batter: 'Batter', bowler: 'Bowler' },
  });
});

test('rebuilds zero-ball and partial-over run rates from persisted deliveries', () => {
  const rows = rebuildInningsRows([
    { inningsId: 'innings-1', inningsNumber: 1, status: 'COMPLETED', totalRuns: 0, wickets: 0, runRate: 0 },
    { inningsId: 'innings-2', inningsNumber: 2, status: 'IN_PROGRESS', totalRuns: 0, wickets: 0, runRate: 9 },
  ], [
    ball({ seq: 1, inningsId: 'innings-1', totalRuns: 10 }),
    ball({ seq: 2, inningsId: 'innings-1', totalRuns: 10 }),
    ball({ seq: 3, inningsId: 'innings-1', totalRuns: 10 }),
  ]);

  assert.equal(rows[0].overs, '0.3');
  assert.equal(rows[0].runRate, 60);
  assert.equal(rows[1].overs, '0.0');
  assert.equal(rows[1].runRate, 0);
});

test('deduplicates a ball event by persisted sequence number', () => {
  const prior = {
    match: null,
    innings: [{ inningsId: 'innings-1', totalRuns: 0, wickets: 0, legalBalls: 0, overs: '0.0' }],
    balls: [ball({ seq: 1 })],
  };
  const result = applyBallEvent(prior, ball({ seq: 1, totalRuns: 6 }));

  assert.equal(result.data, prior);
  assert.equal(result.refreshScoreboard, false);
  assert.equal(result.data.balls.length, 1);
});

test('completed innings event updates status and requests a scoreboard refresh', () => {
  const prior = {
    innings: [{ inningsId: 'innings-1', status: 'IN_PROGRESS', totalRuns: 0, wickets: 0, legalBalls: 5, overs: '0.5' }],
    balls: [],
  };
  const result = applyBallEvent(prior, ball({ seq: 6, totalRuns: 2, inningsStatus: 'COMPLETED' }));

  assert.equal(result.data.innings[0].status, 'COMPLETED');
  assert.equal(result.data.innings[0].legalBalls, 6);
  assert.equal(result.data.innings[0].overs, '1.0');
  assert.equal(result.refreshScoreboard, true);
});

test('a ball from a newly created innings is retained and requests a scoreboard refresh', () => {
  const prior = { innings: [{ inningsId: 'innings-1' }], balls: [ball({ seq: 1 })] };
  const result = applyBallEvent(prior, ball({ seq: 2, inningsId: 'innings-2', totalRuns: 1 }));

  assert.deepEqual(result.data.balls.map((delivery) => delivery.seq), [1, 2]);
  assert.equal(result.data.innings.length, 1);
  assert.equal(result.refreshScoreboard, true);
});

test('live legal and illegal deliveries recalculate run rate using legal balls only', () => {
  const initial = {
    innings: [{ inningsId: 'innings-1', status: 'IN_PROGRESS', totalRuns: 24, wickets: 1, legalBalls: 2, overs: '0.2', runRate: 72 }],
    balls: [ball({ seq: 1, totalRuns: 12 }), ball({ seq: 2, totalRuns: 12 })],
  };

  const afterLegal = applyBallEvent(initial, ball({ seq: 3, isLegal: true, totalRuns: 6 }));
  assert.equal(afterLegal.data.innings[0].totalRuns, 30);
  assert.equal(afterLegal.data.innings[0].legalBalls, 3);
  assert.equal(afterLegal.data.innings[0].overs, '0.3');
  assert.equal(afterLegal.data.innings[0].runRate, 60);

  const afterIllegal = applyBallEvent(afterLegal.data, ball({ seq: 4, isLegal: false, totalRuns: 5 }));
  assert.equal(afterIllegal.data.innings[0].totalRuns, 35);
  assert.equal(afterIllegal.data.innings[0].legalBalls, 3);
  assert.equal(afterIllegal.data.innings[0].overs, '0.3');
  assert.equal(afterIllegal.data.innings[0].runRate, 70);
});
