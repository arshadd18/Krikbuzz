import { fromPredictionBucket, toPredictionBucket } from './predictions.validation.js';

const POINTS_FOR_EXACT_BUCKET = 10;
const POINTS_FOR_ADJACENT_BUCKET = 3;

const BUCKET_ORDER = ['ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS'];

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function bucketForRuns(runs) {
  if (runs <= 5) return 'ZERO_TO_FIVE';
  if (runs <= 10) return 'SIX_TO_TEN';
  return 'ELEVEN_PLUS';
}

function pointsForPrediction(predictedBucket, actualBucket) {
  const distance = Math.abs(BUCKET_ORDER.indexOf(predictedBucket) - BUCKET_ORDER.indexOf(actualBucket));
  if (distance === 0) return POINTS_FOR_EXACT_BUCKET;
  if (distance === 1) return POINTS_FOR_ADJACENT_BUCKET;
  return 0;
}

export function createPredictionsService(database, { now = () => new Date() } = {}) {
  return {
    async submitPrediction({ matchId, userId, inningsNumber, overNumber, bucket }) {
      try {
        return await database.$transaction(async (transaction) => {
          // The simulator updates this same match row before inserting a ball.
          // The row lock makes the lock check and prediction write atomic against that commit.
          const lockedMatches = await transaction.$queryRaw`
            SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
          `;
          if (lockedMatches.length === 0) throw httpError(404, 'Match not found');

          const innings = await transaction.innings.findUnique({
            where: { matchId_inningsNumber: { matchId, inningsNumber } },
            select: { id: true },
          });
          if (!innings) throw httpError(404, 'Innings not found');

          const firstDelivery = await transaction.ball.findFirst({
            where: { inningsId: innings.id, overNumber },
            select: { id: true },
          });
          if (firstDelivery) throw httpError(409, 'Predictions for this over are locked');

          const prediction = await transaction.prediction.create({
            data: {
              userId,
              matchId,
              inningsNumber,
              overNumber,
              bucket: toPredictionBucket(bucket),
            },
            select: { id: true, matchId: true, inningsNumber: true, overNumber: true, bucket: true, points: true },
          });
          return { ...prediction, bucket: fromPredictionBucket(prediction.bucket) };
        });
      } catch (error) {
        if (error?.code === 'P2002') throw httpError(409, 'You already predicted this over');
        throw error;
      }
    },

    async scoreOver({ matchId, inningsNumber, overNumber }) {
      return database.$transaction(async (transaction) => {
        const innings = await transaction.innings.findUnique({
          where: { matchId_inningsNumber: { matchId, inningsNumber } },
          select: { id: true, status: true },
        });
        if (!innings) throw httpError(404, 'Innings not found');

        const balls = await transaction.ball.findMany({
          where: { inningsId: innings.id, overNumber },
          select: { totalRuns: true, isLegal: true },
          orderBy: { seq: 'asc' },
        });
        const legalDeliveries = balls.reduce((count, ball) => count + Number(ball.isLegal), 0);
        const eligible = legalDeliveries >= 6 || innings.status === 'COMPLETED';
        if (!eligible || balls.length === 0) return { scored: false, scoredCount: 0 };

        const actualRuns = balls.reduce((total, ball) => total + ball.totalRuns, 0);
        const actualBucket = bucketForRuns(actualRuns);
        const predictions = await transaction.prediction.findMany({
          where: { matchId, inningsNumber, overNumber, scoredAt: null },
          select: { id: true, bucket: true },
        });
        const scoredAt = now();
        let scoredCount = 0;
        for (const prediction of predictions) {
          const result = await transaction.prediction.updateMany({
            where: { id: prediction.id, scoredAt: null },
            data: {
              actualRuns,
              actualBucket,
              points: pointsForPrediction(prediction.bucket, actualBucket),
              scoredAt,
            },
          });
          scoredCount += result.count;
        }
        return { scored: true, actualRuns, actualBucket: fromPredictionBucket(actualBucket), scoredCount };
      });
    },

    async leaderboard(matchId) {
      const match = await database.match.findUnique({ where: { id: matchId }, select: { id: true } });
      if (!match) throw httpError(404, 'Match not found');

      const predictions = await database.prediction.findMany({
        where: { matchId },
        select: { userId: true, points: true, user: { select: { name: true } } },
      });
      const totals = new Map();
      for (const prediction of predictions) {
        const row = totals.get(prediction.userId) ?? { userId: prediction.userId, name: prediction.user.name, totalPoints: 0 };
        row.totalPoints += prediction.points;
        totals.set(prediction.userId, row);
      }

      const leaderboard = [...totals.values()].sort((left, right) =>
        right.totalPoints - left.totalPoints || left.name.localeCompare(right.name) || left.userId.localeCompare(right.userId));
      return leaderboard.map((row, index) => ({ ...row, rank: index + 1 }));
    },
  };
}
