import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { ensureDemoMatch } from './simulator/demo-match.js';
import { createPersistDelivery } from './simulator/persist-delivery.js';
import { createSimulator } from './simulator/simulator.js';
import { startBackend } from './server-lifecycle.js';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { matchEventHub } from './realtime/ball-event-hub.js';
import { attachLiveBallFeed } from './realtime/live-ball-feed.js';
import { createPredictionsService } from './modules/predictions/predictions.service.js';
import { createCommentaryService, scheduleBallCommentary } from './modules/ai/commentary.service.js';
import { createLlmProviderFromEnvironment } from './modules/ai/llm-provider.js';
import { createAiRequestCoordinator } from './modules/ai/ai-request-coordinator.js';
import { registerDemoDeliveryPersistence } from './simulator/manual-delivery.js';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const predictions = createPredictionsService(prisma);
  const configuredProvider = createLlmProviderFromEnvironment(process.env, { timeoutMs: env.AI_PROVIDER_TIMEOUT_MS });
  const llmProvider = configuredProvider ? createAiRequestCoordinator(configuredProvider, {
    commentaryDailyBudget: env.AI_COMMENTARY_REQUESTS_PER_DAY,
    interactiveQueueLimit: env.AI_INTERACTIVE_QUEUE_LIMIT,
    rateLimitFallbackMs: env.AI_RATE_LIMIT_FALLBACK_MS,
    rateLimitMaxBackoffMs: env.AI_RATE_LIMIT_MAX_BACKOFF_MS,
  }) : null;
  const commentary = createCommentaryService(prisma, {
    provider: llmProvider,
    samplingPolicy: {
      boundaries: env.AI_COMMENTARY_SAMPLE_BOUNDARIES,
      wickets: env.AI_COMMENTARY_SAMPLE_WICKETS,
      overCompletions: env.AI_COMMENTARY_SAMPLE_OVER_COMPLETIONS,
    },
  });
  startBackend({
    database: prisma,
    initializeDemo: ensureDemoMatch,
    createPersistence: (database) => {
      const persistNextDelivery = createPersistDelivery(database, {
        onPersisted: async (ball, inningsResult) => {
          matchEventHub.publish({
            ...ball,
            inningsNumber: inningsResult.inningsNumber,
            inningsStatus: inningsResult.status,
          });
          scheduleBallCommentary(commentary, matchEventHub, ball);
          if ((ball.isLegal && ball.legalBallNumber % 6 === 0) || inningsResult.status === 'COMPLETED') {
            try {
              await predictions.scoreOver({ matchId: ball.matchId, inningsNumber: inningsResult.inningsNumber, overNumber: ball.overNumber });
            } catch (error) {
              console.error('Prediction scoring failed:', error);
            }
          }
        },
      });
      registerDemoDeliveryPersistence(persistNextDelivery);
      return persistNextDelivery;
    },
    makeSimulator: createSimulator,
    listen: () => new Promise((resolve, reject) => {
      const server = createServer(app);
      attachLiveBallFeed(server, { database: prisma, eventHub: matchEventHub });
      server.once('error', reject);
      server.listen(env.PORT, () => resolve(server));
    }),
  }).then(({ shutdown }) => {
    let shuttingDown = false;
    const handleSignal = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      shutdown().then(() => process.exit(0)).catch((error) => {
        console.error('Backend shutdown failed:', error);
        process.exit(1);
      });
    };
    process.on('SIGINT', handleSignal);
    process.on('SIGTERM', handleSignal);
  }).catch((error) => {
    console.error('Unexpected backend startup error:', error);
    process.exitCode = 1;
  });
}
