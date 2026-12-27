import { matchIdSchema } from '../matches/matches.validation.js';
import { chatHistoryQuerySchema, chatMessageSchema } from './chat.validation.js';

export function createChatController(service) {
  return {
    async sendMessage(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const { text } = chatMessageSchema.parse(request.body);
        const message = await service.sendMessage({ matchId, userId: request.user.id, text });
        return response.status(201).json({ message });
      } catch (error) {
        if (error.name === 'ZodError') {
          return response.status(400).json({
            error: 'Invalid chat message',
            details: error.issues.map(({ path, message }) => ({ path, message })),
          });
        }
        return next(error);
      }
    },

    async getHistory(request, response, next) {
      try {
        const matchId = matchIdSchema.parse(request.params.id);
        const pagination = chatHistoryQuerySchema.parse(request.query);
        const messages = await service.listRecentMessages(matchId, pagination);
        return response.json({ messages });
      } catch (error) {
        if (error.name === 'ZodError') {
          return response.status(400).json({ error: 'Invalid chat history query' });
        }
        return next(error);
      }
    },
  };
}
