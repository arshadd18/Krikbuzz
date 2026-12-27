import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery, createInningsState, formatOvers, reconstructInningsState } from '../src/modules/scoring/cricket-engine.js';

const play = (state, input = {}) => applyDelivery(state, { batter: 'Batter', bowler: 'Bowler', ...input });

test('normal dots and boundaries separate batter runs from team totals', () => {
  const state = createInningsState();
  assert.equal(play(state, { batterRuns: 0 }).delivery.totalRuns, 0);
  const boundary = play(state, { batterRuns: 4 });
  assert.equal(boundary.delivery.batterRuns, 4);
  assert.equal(boundary.innings.totalRuns, 4);
  assert.equal(boundary.innings.extras, 0);
});

test('wide and no-ball add extras without advancing legal-ball count', () => {
  const state = createInningsState();
  const wide = play(state, { type: 'WIDE', extrasRuns: 1 });
  const noBall = play(state, { type: 'NO_BALL', extrasRuns: 1, batterRuns: 4 });
  assert.equal(wide.delivery.isLegal, false);
  assert.equal(noBall.delivery.isLegal, false);
  assert.equal(state.legalBalls, 0);
  assert.equal(state.totalRuns, 6);
  assert.equal(noBall.delivery.totalRuns, 5);
});

test('byes and leg-byes are extras and count as legal deliveries', () => {
  const state = createInningsState();
  const bye = play(state, { type: 'BYE', extrasRuns: 2 });
  const legBye = play(state, { type: 'LEG_BYE', extrasRuns: 1 });
  assert.equal(bye.delivery.byeRuns, 2);
  assert.equal(legBye.delivery.legByeRuns, 1);
  assert.equal(bye.delivery.isLegal, true);
  assert.equal(state.legalBalls, 2);
  assert.equal(state.totalRuns, 3);
});

test('wicket increments wickets and completes innings at configured limit', () => {
  const state = createInningsState({ wicketLimit: 1, legalBallLimit: 120 });
  const result = play(state, { isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'Batter' });
  assert.equal(result.innings.wickets, 1);
  assert.equal(result.innings.status, 'COMPLETED');
  assert.throws(() => play(state), /completed innings/);
});

test('six legal deliveries progress the over; illegal balls do not', () => {
  const state = createInningsState({ legalBallLimit: 18 });
  for (let i = 0; i < 5; i += 1) play(state);
  const illegal = play(state, { type: 'WIDE' });
  assert.equal(illegal.delivery.overNumber, 1);
  const sixth = play(state, { type: 'BYE', extrasRuns: 1 });
  assert.equal(sixth.delivery.legalBallNumber, 6);
  const nextOver = play(state);
  assert.equal(nextOver.delivery.overNumber, 2);
  assert.equal(nextOver.delivery.deliveryNumber, 1);
  assert.equal(formatOvers(state.legalBalls), '1.1');
});

test('reconstructs six legal balls followed by a wide in the next over', () => {
  const rows = [
    { seq: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1, isLegal: true, wideRuns: 0 },
    { seq: 2, overNumber: 1, deliveryNumber: 2, legalBallNumber: 2, isLegal: true, wideRuns: 0 },
    { seq: 3, overNumber: 1, deliveryNumber: 3, legalBallNumber: null, isLegal: false, wideRuns: 1 },
    { seq: 4, overNumber: 1, deliveryNumber: 4, legalBallNumber: 3, isLegal: true, wideRuns: 0 },
    { seq: 5, overNumber: 1, deliveryNumber: 5, legalBallNumber: 4, isLegal: true, wideRuns: 0 },
    { seq: 6, overNumber: 1, deliveryNumber: 6, legalBallNumber: 5, isLegal: true, wideRuns: 0 },
    { seq: 7, overNumber: 1, deliveryNumber: 7, legalBallNumber: 6, isLegal: true, wideRuns: 0 },
    { seq: 8, overNumber: 2, deliveryNumber: 1, legalBallNumber: null, isLegal: false, wideRuns: 1 },
  ].map((position) => ({
    ...position,
    batterRuns: 0,
    noBallRuns: 0,
    byeRuns: 0,
    legByeRuns: 0,
    penaltyRuns: 0,
    totalRuns: position.wideRuns,
    isWicket: false,
  }));

  const state = reconstructInningsState(rows);

  assert.equal(state.legalBalls, 6);
  assert.equal(state.totalRuns, 2);
  assert.equal(state.extras, 2);
  assert.equal(state.deliveriesInOver, 1);
  assert.equal(state.nextOverNumber, 2);
  assert.equal(state.nextDeliveryNumber, 2);
});

test('legal-ball limit completes innings', () => {
  const state = createInningsState({ legalBallLimit: 1 });
  const result = play(state);
  assert.equal(result.innings.status, 'COMPLETED');
  assert.equal(result.innings.ballsRemaining, 0);
});

test('wide deliveries allow only the specified dismissal categories', () => {
  for (const wicketType of ['STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_THE_FIELD']) {
    const state = createInningsState();
    assert.equal(play(state, { type: 'WIDE', isWicket: true, wicketType, dismissedBatter: 'Batter' }).innings.wickets, 1);
  }
  for (const wicketType of ['BOWLED', 'CAUGHT', 'LBW', 'HIT_BALL_TWICE']) {
    const state = createInningsState();
    assert.throws(() => play(state, { type: 'WIDE', isWicket: true, wicketType, dismissedBatter: 'Batter' }), /Invalid dismissal/);
    assert.equal(state.wickets, 0);
    assert.equal(state.totalRuns, 0);
    assert.equal(state.legalBalls, 0);
  }
});

test('no-ball deliveries allow only the specified dismissal categories', () => {
  for (const wicketType of ['RUN_OUT', 'OBSTRUCTING_THE_FIELD', 'HIT_BALL_TWICE']) {
    const state = createInningsState();
    assert.equal(play(state, { type: 'NO_BALL', isWicket: true, wicketType, dismissedBatter: 'Batter' }).innings.wickets, 1);
  }
  for (const wicketType of ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET']) {
    const state = createInningsState();
    assert.throws(() => play(state, { type: 'NO_BALL', isWicket: true, wicketType, dismissedBatter: 'Batter' }), /Invalid dismissal/);
    assert.equal(state.wickets, 0);
    assert.equal(state.totalRuns, 0);
    assert.equal(state.legalBalls, 0);
  }
});
