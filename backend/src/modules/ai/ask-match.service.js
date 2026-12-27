import { createAiRateLimiter } from './ai.rate-limit.js';

const UNAVAILABLE_ANSWER = 'That information is unavailable in the stored match data.';

const ALLOWED_INTENTS = new Set([
  'CURRENT_BATTING_TEAM',
  'CURRENT_SCORE',
  'WICKETS',
  'OVERS',
  'VENUE',
  'TOP_SCORER',
  'UNSUPPORTED',
]);

function serviceError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function computeTopScorer(balls) {
  const totals = new Map();
  for (const ball of balls) {
    if (!ball?.batter) continue;
    const runs = Number.isFinite(ball.batterRuns) ? ball.batterRuns : 0;
    totals.set(ball.batter, (totals.get(ball.batter) ?? 0) + runs);
  }
  if (totals.size === 0) return null;
  const [batter, runs] = [...totals.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0];
  return { batter, runs };
}

function parseIntentProposal(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw serviceError(503, 'AI answer provider returned an invalid response');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.intent !== 'string') {
    throw serviceError(503, 'AI answer provider returned an invalid response');
  }
  const intent = parsed.intent.trim().toUpperCase();
  return ALLOWED_INTENTS.has(intent) ? intent : 'UNSUPPORTED';
}

function formatGroundedAnswer(intent, { match, activeInnings, topScorer }) {
  switch (intent) {
    case 'CURRENT_BATTING_TEAM':
      if (!activeInnings?.battingTeam) return UNAVAILABLE_ANSWER;
      return `${activeInnings.battingTeam} are currently batting in innings ${activeInnings.inningsNumber}.`;
    case 'CURRENT_SCORE':
      if (!activeInnings) return UNAVAILABLE_ANSWER;
      return `${activeInnings.battingTeam} are ${activeInnings.totalRuns}/${activeInnings.wickets} in ${activeInnings.overs} overs.`;
    case 'WICKETS':
      if (!activeInnings) return UNAVAILABLE_ANSWER;
      return `${activeInnings.battingTeam} have lost ${activeInnings.wickets} wicket${activeInnings.wickets === 1 ? '' : 's'} in innings ${activeInnings.inningsNumber}.`;
    case 'OVERS':
      if (!activeInnings) return UNAVAILABLE_ANSWER;
      return `${activeInnings.overs} overs have been bowled in innings ${activeInnings.inningsNumber}.`;
    case 'VENUE':
      if (!match.venue) return UNAVAILABLE_ANSWER;
      return `The match is being played at ${match.venue}.`;
    case 'TOP_SCORER':
      if (!topScorer || !activeInnings) return UNAVAILABLE_ANSWER;
      return `${topScorer.batter} is the top scorer in innings ${activeInnings.inningsNumber} with ${topScorer.runs} run${topScorer.runs === 1 ? '' : 's'}.`;
    case 'UNSUPPORTED':
    default:
      return UNAVAILABLE_ANSWER;
  }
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

      let rawProposal;
      try {
        rawProposal = await provider.complete({
          feature: 'ask',
          priority: 'interactive',
          systemPrompt: 'Classify the user question into exactly one intent from allowedIntents. Return only JSON: {"intent":"ONE_OF_ALLOWED_INTENTS"}. Use "UNSUPPORTED" if the question is not about current batting team, current score, wickets, overs, venue, or top scorer.',
          userPrompt: JSON.stringify({ question, allowedIntents: [...ALLOWED_INTENTS] }),
          maxTokens: 60,
        });
      } catch {
        logger.error('Ask the Match provider failed');
        throw serviceError(503, 'AI answer provider is temporarily unavailable');
      }

      const intent = parseIntentProposal(rawProposal);
      if (intent === 'UNSUPPORTED') return UNAVAILABLE_ANSWER;

      const inningsRows = await database.innings.findMany({
        where: { matchId },
        orderBy: { inningsNumber: 'asc' },
        select: { id: true, inningsNumber: true, battingTeam: true, bowlingTeam: true, status: true },
      });
      const currentRow = inningsRows.find((row) => row.status === 'IN_PROGRESS') ?? inningsRows.at(-1) ?? null;

      let activeInnings = null;
      let topScorer = null;
      if (currentRow) {
        const [aggregate, wickets, legalDeliveries, batterBalls] = await Promise.all([
          database.ball.aggregate({ where: { inningsId: currentRow.id }, _sum: { totalRuns: true }, _count: { _all: true } }),
          database.ball.count({ where: { inningsId: currentRow.id, isWicket: true } }),
          database.ball.count({ where: { inningsId: currentRow.id, isLegal: true } }),
          intent === 'TOP_SCORER'
            ? database.ball.findMany({ where: { inningsId: currentRow.id }, select: { batter: true, batterRuns: true } })
            : Promise.resolve([]),
        ]);
        activeInnings = {
          inningsNumber: currentRow.inningsNumber,
          battingTeam: currentRow.battingTeam,
          bowlingTeam: currentRow.bowlingTeam,
          status: currentRow.status,
          totalRuns: aggregate._sum.totalRuns ?? 0,
          wickets,
          legalDeliveries,
          overs: formatOvers(legalDeliveries),
        };
        if (intent === 'TOP_SCORER') {
          topScorer = computeTopScorer(batterBalls);
        }
      }

      return formatGroundedAnswer(intent, { match, activeInnings, topScorer });
    },
  };
}

export { ALLOWED_INTENTS, UNAVAILABLE_ANSWER };
