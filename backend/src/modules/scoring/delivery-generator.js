const OUTCOMES = [
  { type: 'NORMAL', weight: 0.70 },
  { type: 'WIDE', weight: 0.10 },
  { type: 'NO_BALL', weight: 0.04 },
  { type: 'BYE', weight: 0.04 },
  { type: 'LEG_BYE', weight: 0.04 },
  { type: 'WICKET', weight: 0.08 },
];
const RUNS = [0, 1, 2, 3, 4, 6];
const NORMAL_WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_THE_FIELD', 'HIT_BALL_TWICE'];
const WIDE_WICKET_TYPES = ['STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_THE_FIELD'];
const NO_BALL_WICKET_TYPES = ['RUN_OUT', 'OBSTRUCTING_THE_FIELD', 'HIT_BALL_TWICE'];

function pick(items, random) {
  return items[Math.floor(random() * items.length)];
}

export function createDeliveryGenerator({
  random = Math.random,
  batters = ['Batter 1', 'Batter 2'],
  bowlers = ['Bowler 1'],
} = {}) {
  if (typeof random !== 'function') throw new TypeError('random must be a function');
  if (!Array.isArray(batters) || batters.length === 0 || batters.some((name) => typeof name !== 'string' || !name.trim())) throw new TypeError('batters must contain player names');
  if (!Array.isArray(bowlers) || bowlers.length === 0 || bowlers.some((name) => typeof name !== 'string' || !name.trim())) throw new TypeError('bowlers must contain player names');

  function randomUnit() {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new RangeError('random must return a number from 0 inclusive to 1 exclusive');
    return value;
  }

  return function generateDelivery() {
    const outcomeRoll = randomUnit();
    let cumulative = 0;
    let type = OUTCOMES.at(-1).type;
    for (const outcome of OUTCOMES) {
      cumulative += outcome.weight;
      if (outcomeRoll < cumulative) { type = outcome.type; break; }
    }

    const batter = pick(batters, randomUnit);
    const bowler = pick(bowlers, randomUnit);
    if (type === 'WICKET') {
      const wicketType = pick(NORMAL_WICKET_TYPES, randomUnit);
      return { batter, bowler, isWicket: true, wicketType, dismissedBatter: batter };
    }
    if (type === 'NORMAL') return { batter, bowler, type, batterRuns: pick(RUNS, randomUnit) };
    if (type === 'WIDE') {
      const isWicket = randomUnit() > 0.98;
      return isWicket
        ? { batter, bowler, type, extrasRuns: 1, isWicket, wicketType: pick(WIDE_WICKET_TYPES, randomUnit), dismissedBatter: batter }
        : { batter, bowler, type, extrasRuns: 1 };
    }
    if (type === 'NO_BALL') return { batter, bowler, type, batterRuns: pick(RUNS, randomUnit), extrasRuns: 1 };
    if (type === 'BYE' || type === 'LEG_BYE') return { batter, bowler, type, extrasRuns: 1 + Math.floor(randomUnit() * 3) };
    return { batter, bowler, type: 'NORMAL', batterRuns: 0 };
  };
}
