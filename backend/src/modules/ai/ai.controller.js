import { z } from 'zod';
import { matchIdSchema } from '../matches/matches.validation.js';

const questionSchema = z.object({
  question: z.string().trim().min(5).max(500),
}).strict();

export function createAiController(service) {
  return {
    async askMatch(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const { question } = questionSchema.parse(request.body);
        const answer = await service.answer({
          matchId,
          question,
          clientKey: request.ip || request.socket?.remoteAddress || 'unknown',
        });
        return response.json({ answer });
      } catch (error) {
        if (error.name === 'ZodError') {
          return response.status(400).json({
            error: 'Invalid question',
            details: error.issues.map(({ path, message }) => ({ path, message })),
          });
        }
        return next(error);
      }
    },
  };
}
