import { matchIdSchema, sinceSchema } from './matches.validation.js';

export function createMatchesController(service) {
  return {
    async getMatches(_request, response, next) {
      try { response.json({ matches: await service.listMatches() }); }
      catch (error) { next(error); }
    },
    async getMatchBalls(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const since = request.query.since === undefined ? 0 : sinceSchema.parse(request.query.since);
        const match = await service.findMatch(matchId);
        if (!match) return response.status(404).json({ error: 'Match not found' });
        response.json({ balls: await service.listBallsAfter(matchId, since) });
      } catch (error) { next(error); }
    },
    async getMatchScoreboard(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const scoreboard = await service.getScoreboard(matchId);
        if (!scoreboard) return response.status(404).json({ error: 'Match not found' });
        return response.json(scoreboard);
      } catch (error) { next(error); }
    },
  };
}
