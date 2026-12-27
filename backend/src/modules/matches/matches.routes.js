import { Router } from 'express';
import { createMatchesController } from './matches.controller.js';
import { createMatchesService } from './matches.service.js';
import { prisma } from '../../lib/prisma.js';
import { createAuthenticate } from '../../middleware/auth.middleware.js';
import { readAuthToken } from '../auth/auth.token.js';
import { createPredictionsController } from '../predictions/predictions.controller.js';
import { createPredictionsService } from '../predictions/predictions.service.js';
import { createChatController } from '../chat/chat.controller.js';
import { createChatService } from '../chat/chat.service.js';
import { createModerationService } from '../chat/chat.moderation.js';
import { createAiController } from '../ai/ai.controller.js';
import { createAskMatchService } from '../ai/ask-match.service.js';
import { env } from '../../config/env.js';
import { getSharedAiProvider } from '../ai/ai-runtime.js';
import { matchEventHub } from '../../realtime/ball-event-hub.js';
import { createSimulationController } from './simulation.controller.js';
import { createSimulationService } from './simulation.service.js';
import { createSimulationRoutes } from './simulation.routes.js';
import { persistManualDemoDelivery } from '../../simulator/manual-delivery.js';

const matchesService = createMatchesService(prisma);
const controller = createMatchesController(matchesService);
const predictionsController = createPredictionsController(createPredictionsService(prisma));
const llmProvider = getSharedAiProvider(env);
const chatController = createChatController(createChatService(prisma, {
  moderation: createModerationService({ provider: llmProvider }),
  onAccepted: matchEventHub.publishChat,
}));
const aiController = createAiController(createAskMatchService(prisma, { provider: llmProvider }));
const authenticate = createAuthenticate(prisma, { readToken: readAuthToken });
const simulationController = createSimulationController(createSimulationService(matchesService, {
  simulateNextDelivery: persistManualDemoDelivery,
}));
export const matchRoutes = Router();
matchRoutes.get('/', controller.getMatches);
matchRoutes.get('/:id/scoreboard', controller.getMatchScoreboard);
matchRoutes.get('/:id/balls', controller.getMatchBalls);
matchRoutes.post('/:id/predictions', authenticate, predictionsController.submitPrediction);
matchRoutes.get('/:id/leaderboard', predictionsController.getLeaderboard);
matchRoutes.post('/:id/chat', authenticate, chatController.sendMessage);
matchRoutes.get('/:id/chat', chatController.getHistory);
matchRoutes.post('/:id/ask', aiController.askMatch);
matchRoutes.use(createSimulationRoutes({ authenticate, controller: simulationController }));

