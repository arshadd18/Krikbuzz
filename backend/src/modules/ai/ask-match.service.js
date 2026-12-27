import { createAiRateLimiter } from './ai.rate-limit.js';

const UNAVAILABLE_ANSWER = 'That information is unavailable in the stored match data.';

function serviceError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function createAskMatchService(database, { provider = null, rateLimiter = createAiRateLimiter(), logger = console } = {}) {
  return {
    async answer({ matchId, question, clientKey }) {
      rateLimiter.consume(clientKey);
      const match = await database.match.findUnique({
        where: { id: matchId },
        select: { id: true, homeTeam: true, awayTeam: true, venue: true, status: true },
      });
      if (!match) throw serviceError(404, 'Match not found');
      if (!provider) throw serviceError(503, 'AI answers are unavailable because no LLM provider is configured');

      const inningsRows = await database.innings.findMany({
        where: { matchId },
        orderBy: { inningsNumber: 'asc' },
        select: { id: true, inningsNumber: true, battingTeam: true, bowlingTeam: true, status: true },
      });
      const innings = await Promise.all(inningsRows.map(async (row) => {
        const [aggregate, wickets, legalDeliveries, recentBalls] = await Promise.all([
          database.ball.aggregate({ where: { inningsId: row.id }, _sum: { totalRuns: true }, _count: { _all: true } }),
          database.ball.count({ where: { inningsId: row.id, isWicket: true } }),
          database.ball.count({ where: { inningsId: row.id, isLegal: true } }),
          database.ball.findMany({
            where: { inningsId: row.id },
            orderBy: { seq: 'desc' },
            take: 12,
            select: { seq: true, overNumber: true, deliveryNumber: true, batter: true, bowler: true, totalRuns: true, batterRuns: true, wideRuns: true, noBallRuns: true, byeRuns: true, legByeRuns: true, penaltyRuns: true, isWicket: true, wicketType: true, dismissedBatter: true },
          }),
        ]);
        return {
          inningsNumber: row.inningsNumber,
          battingTeam: row.battingTeam,
          bowlingTeam: row.bowlingTeam,
          status: row.status,
          totalRuns: aggregate._sum.totalRuns ?? 0,
          wickets,
          legalDeliveries,
          deliveryCount: aggregate._count._all,
          recentDeliveries: recentBalls.reverse(),
        };
      }));
      const context = { match, innings };

      let response;
      try {
        response = JSON.parse(await provider.complete({
          feature: 'ask',
          priority: 'interactive',
          systemPrompt: 'Answer the user only from the supplied JSON database context. Do not invent or infer scores, wickets, players, statistics, or events. If the context does not establish the answer, return JSON with supported false. Return only JSON: {"supported":boolean,"answer":"one concise sentence"}.',
          userPrompt: JSON.stringify({ question, context }),
          maxTokens: 180,
        }));
      } catch {
        logger.error('Ask the Match provider failed');
        throw serviceError(503, 'AI answer provider is temporarily unavailable');
      }
      if (!response || typeof response.supported !== 'boolean' || typeof response.answer !== 'string') {
        throw serviceError(503, 'AI answer provider returned an invalid response');
      }
      if (!response.supported) return UNAVAILABLE_ANSWER;
      const answer = response.answer.trim().replace(/\s+/g, ' ');
      if (!answer || answer.length > 500) throw serviceError(503, 'AI answer provider returned an invalid response');
      return answer;
    },
  };
}

export { UNAVAILABLE_ANSWER };
