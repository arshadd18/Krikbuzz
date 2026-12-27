import { matchIdSchema } from '../matches/matches.validation.js';
import { predictionSubmissionSchema } from './predictions.validation.js';

export function createPredictionsController(service) {
  return {
    async submitPrediction(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const input = predictionSubmissionSchema.parse(request.body);
        const prediction = await service.submitPrediction({
          matchId,
          userId: request.user.id,
          inningsNumber: input.innings,
          overNumber: input.over,
          bucket: input.bucket,
        });
        return response.status(201).json({ prediction });
      } catch (error) {
        if (error.name === 'ZodError') {
          return response.status(400).json({
            error: 'Invalid prediction request',
            details: error.issues.map(({ path, message }) => ({ path, message })),
          });
        }
        return next(error);
      }
    },

    async getLeaderboard(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        return response.json({ leaderboard: await service.leaderboard(matchId) });
      } catch (error) {
        if (error.name === 'ZodError') return response.status(400).json({ error: 'Invalid match ID' });
        return next(error);
      }
    },
  };
}
