import { createChatRateLimiter } from './chat.rate-limit.js';
import { createModerationService } from './chat.moderation.js';

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function publicMessage(row) {
  return {
    id: row.id,
    matchId: row.matchId,
    text: row.text,
    createdAt: row.createdAt,
    sender: { id: row.user.id, name: row.user.name },
  };
}

export function createChatService(database, {
  moderation = createModerationService(),
  rateLimiter = createChatRateLimiter(),
  onAccepted = () => {},
  logger = console,
} = {}) {
  if (typeof onAccepted !== 'function') throw new TypeError('onAccepted must be a function');
  return {
    async sendMessage({ matchId, userId, text }) {
      const match = await database.match.findUnique({ where: { id: matchId }, select: { id: true } });
      if (!match) throw httpError(404, 'Match not found');

      rateLimiter.consume(userId);
      const result = await moderation.moderate(text);
      if (!result.allowed) throw httpError(422, result.reason || 'Message was rejected by moderation');

      const row = await database.chatMessage.create({
        data: { matchId, userId, text },
        select: {
          id: true,
          matchId: true,
          text: true,
          createdAt: true,
          user: { select: { id: true, name: true } },
        },
      });
      const message = publicMessage(row);
      if (result.mode) message.moderationMode = result.mode;
      try {
        await onAccepted(message);
      } catch (error) {
        logger.error('Saved chat message could not be broadcast:', error);
      }
      return message;
    },

    async listRecentMessages(matchId, { limit, offset }) {
      const match = await database.match.findUnique({ where: { id: matchId }, select: { id: true } });
      if (!match) throw httpError(404, 'Match not found');
      const newestFirst = await database.chatMessage.findMany({
        where: { matchId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        select: {
          id: true,
          matchId: true,
          text: true,
          createdAt: true,
          user: { select: { id: true, name: true } },
        },
      });
      return newestFirst.reverse().map(publicMessage);
    },
  };
}
