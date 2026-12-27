const BATTER_RUNS = new Set([0, 1, 2, 3, 4, 6]);

function nonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${field} must be a nonnegative integer`);
  return value;
}

function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${field} must be a positive integer`);
  return value;
}

export function createInningsState({ wicketLimit = 10, legalBallLimit = 120 } = {}) {
  return {
    totalRuns: 0, batterRuns: 0, extras: 0, wickets: 0, legalBalls: 0,
    deliveriesInOver: 0,
    wicketLimit: positiveInteger(wicketLimit, 'wicketLimit'),
    legalBallLimit: positiveInteger(legalBallLimit, 'legalBallLimit'),
    status: 'IN_PROGRESS',
  };
}

export function formatOvers(legalBalls) {
  nonNegativeInteger(legalBalls, 'legalBalls');
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function ballsRemaining(state) { return Math.max(0, state.legalBallLimit - state.legalBalls); }

export function applyDelivery(state, input) {
  if (state.status !== 'IN_PROGRESS') throw new Error('Cannot apply a delivery to a completed innings');
  const { batter, bowler, type = 'NORMAL', batterRuns = 0, extrasRuns = 0, isWicket = false, wicketType = null, dismissedBatter = null } = input;
  if (!batter || !bowler) throw new TypeError('batter and bowler are required');
  nonNegativeInteger(batterRuns, 'batterRuns');
  nonNegativeInteger(extrasRuns, 'extrasRuns');
  if (!['NORMAL', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'].includes(type)) throw new TypeError('Unsupported delivery type');
  if (type === 'NORMAL' && !BATTER_RUNS.has(batterRuns)) throw new RangeError('Normal batter runs must be 0, 1, 2, 3, 4, or 6');
  if (type !== 'NORMAL' && type !== 'NO_BALL' && batterRuns !== 0) throw new RangeError('Batter runs are not allowed for this delivery type');
  if (type === 'NO_BALL' && !BATTER_RUNS.has(batterRuns)) throw new RangeError('No-ball batter runs must be 0, 1, 2, 3, 4, or 6');
  if (type === 'WIDE' && isWicket && !['STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_THE_FIELD'].includes(wicketType)) throw new TypeError('Invalid dismissal type on a wide');
  if (type === 'NO_BALL' && isWicket && !['RUN_OUT', 'OBSTRUCTING_THE_FIELD', 'HIT_BALL_TWICE'].includes(wicketType)) throw new TypeError('Invalid dismissal type on a no-ball');
  if (isWicket && (!wicketType || !dismissedBatter)) throw new TypeError('Wicket type and dismissed batter are required for a wicket');

  const wideRuns = type === 'WIDE' ? Math.max(1, extrasRuns) : 0;
  const noBallRuns = type === 'NO_BALL' ? Math.max(1, extrasRuns) : 0;
  const byeRuns = type === 'BYE' ? extrasRuns : 0;
  const legByeRuns = type === 'LEG_BYE' ? extrasRuns : 0;
  const isLegal = type !== 'WIDE' && type !== 'NO_BALL';
  const totalRuns = batterRuns + wideRuns + noBallRuns + byeRuns + legByeRuns;
  const nextLegalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const nextWickets = state.wickets + (isWicket ? 1 : 0);
  const overNumber = Math.floor(state.legalBalls / 6) + 1;
  const deliveryNumber = state.deliveriesInOver + 1;
  const completed = nextWickets >= state.wicketLimit || nextLegalBalls >= state.legalBallLimit;
  const delivery = {
    batter, bowler, batterRuns, wideRuns, noBallRuns, byeRuns, legByeRuns, penaltyRuns: 0,
    totalRuns, isLegal, isWicket, wicketType: isWicket ? wicketType : null,
    dismissedBatter: isWicket ? dismissedBatter : null,
    overNumber, deliveryNumber, legalBallNumber: isLegal ? nextLegalBalls : null,
  };

  state.totalRuns += totalRuns;
  state.batterRuns += batterRuns;
  state.extras += wideRuns + noBallRuns + byeRuns + legByeRuns;
  state.wickets = nextWickets;
  state.legalBalls = nextLegalBalls;
  state.deliveriesInOver = isLegal && nextLegalBalls % 6 === 0 ? 0 : deliveryNumber;
  state.status = completed ? 'COMPLETED' : 'IN_PROGRESS';

  return { delivery, innings: {
    totalRuns: state.totalRuns, batterRuns, extras: wideRuns + noBallRuns + byeRuns + legByeRuns,
    wickets: state.wickets, legalBalls: state.legalBalls, overs: formatOvers(state.legalBalls),
    ballsRemaining: ballsRemaining(state), status: state.status,
  } };
}

export function reconstructInningsState(balls, { wicketLimit = 10, legalBallLimit = 120 } = {}) {
  if (!Array.isArray(balls)) throw new TypeError('balls must be an ordered array');
  const state = createInningsState({ wicketLimit, legalBallLimit });
  let previousSeq = 0;
  let expectedDeliveryNumber = 1;

  for (const ball of balls) {
    if (!Number.isSafeInteger(ball.seq) || ball.seq <= previousSeq) throw new Error('Ball sequence must be strictly increasing');
    if (!Number.isSafeInteger(ball.overNumber) || !Number.isSafeInteger(ball.deliveryNumber)) throw new Error('Ball delivery position is invalid');
    const expectedOver = Math.floor(state.legalBalls / 6) + 1;
    if (ball.overNumber !== expectedOver || ball.deliveryNumber !== expectedDeliveryNumber) throw new Error(`Inconsistent delivery position at sequence ${ball.seq}`);
    if (ball.deliveryNumber < 1 || ball.deliveryNumber > 6 + balls.filter((item) => item.overNumber === ball.overNumber && (item.seq ?? 0) <= ball.seq && !item.isLegal).length) throw new Error('Invalid delivery number');
    const runFields = ['batterRuns', 'wideRuns', 'noBallRuns', 'byeRuns', 'legByeRuns', 'penaltyRuns'];
    if (runFields.some((field) => !Number.isSafeInteger(ball[field]) || ball[field] < 0)) throw new Error(`Invalid run value at sequence ${ball.seq}`);
    const extrasTotal = ball.wideRuns + ball.noBallRuns + ball.byeRuns + ball.legByeRuns + ball.penaltyRuns;
    if (ball.totalRuns !== ball.batterRuns + extrasTotal) throw new Error(`Inconsistent run total at sequence ${ball.seq}`);
    const illegal = ball.wideRuns > 0 || ball.noBallRuns > 0;
    if (ball.isLegal === illegal) throw new Error(`Inconsistent legality at sequence ${ball.seq}`);
    const expectedLegalNumber = ball.isLegal ? state.legalBalls + 1 : null;
    if (ball.legalBallNumber !== expectedLegalNumber) throw new Error(`Inconsistent legal-ball number at sequence ${ball.seq}`);

    state.totalRuns += ball.totalRuns;
    state.batterRuns += ball.batterRuns;
    state.extras += extrasTotal;
    if (ball.isWicket) state.wickets += 1;
    if (ball.isLegal) state.legalBalls += 1;
    state.deliveriesInOver = ball.isLegal && state.legalBalls % 6 === 0 ? 0 : ball.deliveryNumber;
    expectedDeliveryNumber = state.deliveriesInOver + 1;
    previousSeq = ball.seq;
    if (state.wickets >= state.wicketLimit || state.legalBalls >= state.legalBallLimit) state.status = 'COMPLETED';
    if (state.status === 'COMPLETED' && ball !== balls.at(-1)) throw new Error('Balls exist after innings completion');
  }

  state.nextOverNumber = Math.floor(state.legalBalls / 6) + 1;
  state.nextDeliveryNumber = state.deliveriesInOver + 1;
  return state;
}
