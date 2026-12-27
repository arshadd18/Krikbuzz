import { matchIdSchema } from './matches.validation.js';

export function createSimulationController(service) {
  return {
    async simulate(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const ball = await service.simulateMatch(matchId);
        return response.status(200).json({ ball });
      } catch (error) {
        if (error.name === 'ZodError') return response.status(400).json({ error: 'Invalid match ID' });
        return next(error);
      }
    },
  };
}
