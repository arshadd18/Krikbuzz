import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeliveryGenerator } from '../src/modules/scoring/delivery-generator.js';
import { applyDelivery, createInningsState } from '../src/modules/scoring/cricket-engine.js';

function constantRandom(value) { return () => value; }
function sequenceRandom(values) { let index = 0; return () => values[index++ % values.length]; }

test('weighted rolls deterministically produce every supported delivery category', () => {
  const cases = [
    [0.1, 'NORMAL'], [0.71, 'WIDE'], [0.81, 'NO_BALL'],
    [0.86, 'BYE'], [0.90, 'LEG_BYE'], [0.95, 'WICKET'],
  ];
  for (const [roll, expected] of cases) {
    const delivery = createDeliveryGenerator({ random: constantRandom(roll) })();
    assert.equal(delivery.type ?? (delivery.isWicket ? 'WICKET' : 'NORMAL'), expected);
  }
});

test('generator is deterministic and uses configured players', () => {
  const values = [0.1, 0.75, 0.75, 0.99];
  let index = 0;
  const generate = createDeliveryGenerator({ random: () => values[index++], batters: ['A', 'B'], bowlers: ['X', 'Y'] });
  assert.deepEqual(generate(), { batter: 'B', bowler: 'Y', type: 'NORMAL', batterRuns: 6 });
});

test('generated inputs are accepted by the cricket engine over many outcomes', () => {
  let index = 0;
  const values = [0.1, 0.3, 0.7, 0.8, 0.71, 0.81, 0.86, 0.90, 0.95, 0.5];
  const generate = createDeliveryGenerator({ random: () => values[index++ % values.length] });
  const state = createInningsState({ wicketLimit: 100, legalBallLimit: 1000 });
  for (let i = 0; i < 200; i += 1) assert.ok(applyDelivery(state, generate()).delivery);
});

test('wides either have no dismissal or a permitted wide dismissal', () => {
  const ordinaryWide = createDeliveryGenerator({ random: sequenceRandom([0.71, 0.1, 0.1, 0.1]) })();
  assert.equal(ordinaryWide.type, 'WIDE');
  assert.equal(ordinaryWide.isWicket, undefined);
  assert.equal(ordinaryWide.wicketType, undefined);

  const wicketWide = createDeliveryGenerator({ random: sequenceRandom([0.71, 0.1, 0.1, 0.99, 0.1]) })();
  assert.equal(wicketWide.isWicket, true);
  assert.ok(['STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_THE_FIELD'].includes(wicketWide.wicketType));
});

test('no-ball outcome does not require a dismissal type', () => {
  const noBall = createDeliveryGenerator({ random: sequenceRandom([0.81, 0.1, 0.1, 0.1, 0.1]) })();
  assert.equal(noBall.type, 'NO_BALL');
  assert.equal(noBall.isWicket, undefined);
  assert.equal(noBall.wicketType, undefined);
});