import { applyDelivery, reconstructInningsState } from '../modules/scoring/cricket-engine.js';
import { createDeliveryGenerator } from '../modules/scoring/delivery-generator.js';

async function createNextInnings(transaction, match, previousInnings) {
  const inningsNumber = previousInnings.inningsNumber + 1;
  const battingTeam = inningsNumber % 2 === 1 ? match.homeTeam : match.awayTeam;
  const bowlingTeam = inningsNumber % 2 === 1 ? match.awayTeam : match.homeTeam;

  return transaction.innings.create({
    data: {
      matchId: match.id,
      inningsNumber,
      battingTeam,
      bowlingTeam,
      status: 'IN_PROGRESS',
    },
  });
}

async function findOrCreateActiveInnings(transaction, match) {
  const activeInnings = await transaction.innings.findFirst({
    where: { matchId: match.id, status: 'IN_PROGRESS' },
    orderBy: { inningsNumber: 'desc' },
  });
  if (activeInnings) return activeInnings;

  const latestInnings = await transaction.innings.findFirst({
    where: { matchId: match.id },
    orderBy: { inningsNumber: 'desc' },
  });
  if (!latestInnings) throw new Error(`No innings exist for match: ${match.id}`);
  if (latestInnings.status !== 'COMPLETED') throw new Error(`No active innings for match: ${match.id}`);

  return createNextInnings(transaction, match, latestInnings);
}

export function createPersistDelivery(database, { generateDelivery = createDeliveryGenerator(), matchId = 'demo', wicketLimit = 10, legalBallLimit = 120, onPersisted = () => {} } = {}) {
  if (!database || typeof database.$transaction !== 'function') throw new TypeError('database must support $transaction');
  if (typeof generateDelivery !== 'function') throw new TypeError('generateDelivery must be a function');

  if (typeof onPersisted !== 'function') throw new TypeError('onPersisted must be a function');

  return async function persistOneDelivery() {
    const persisted = await database.$transaction(async (transaction) => {
      const lockedMatches = await transaction.$queryRaw`
        SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
      `;
      if (lockedMatches.length === 0) throw new Error(`Match not found: ${matchId}`);

      const match = await transaction.match.findUnique({ where: { id: matchId } });
      if (match.status !== 'LIVE') throw new Error(`Match is not live: ${matchId}`);

      const innings = await findOrCreateActiveInnings(transaction, match);

      const balls = await transaction.ball.findMany({
        where: { inningsId: innings.id },
        orderBy: { seq: 'asc' },
      });
      const state = reconstructInningsState(balls, { wicketLimit, legalBallLimit });
      const input = generateDelivery();
      const result = applyDelivery(state, input);
      const sequence = match.nextBallSeq;

      const claimed = await transaction.match.updateMany({
        where: { id: matchId, status: 'LIVE', nextBallSeq: sequence },
        data: { nextBallSeq: { increment: 1 } },
      });
      if (claimed.count !== 1) throw new Error('Could not claim next match sequence; retry the delivery');

      const ball = await transaction.ball.create({
        data: { matchId, inningsId: innings.id, seq: sequence, ...result.delivery },
      });
      if (result.innings.status === 'COMPLETED') {
        await transaction.innings.update({ where: { id: innings.id }, data: { status: 'COMPLETED' } });
        await createNextInnings(transaction, match, innings);
      }
      return { ball, inningsResult: { ...result.innings, inningsNumber: innings.inningsNumber } };
    });
    await onPersisted(persisted.ball, persisted.inningsResult);
    return persisted.ball;
  };
}
