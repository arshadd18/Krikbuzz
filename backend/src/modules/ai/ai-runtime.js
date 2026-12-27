import { parseAiEnv } from '../../config/ai-env.js';
import { createAiRequestCoordinator } from './ai-request-coordinator.js';
import { createLlmProviderFromEnvironment } from './llm-provider.js';

let sharedInitialized = false;
let sharedProvider = null;

export function createSharedAiProvider(environment = process.env, {
  createProvider = createLlmProviderFromEnvironment,
  createCoordinator = createAiRequestCoordinator,
} = {}) {
  const validated = parseAiEnv(environment);
  const configuredProvider = createProvider(validated, {
    timeoutMs: validated.AI_PROVIDER_TIMEOUT_MS,
  });
  if (!configuredProvider) return null;

  return createCoordinator(configuredProvider, {
    commentaryDailyBudget: validated.AI_COMMENTARY_REQUESTS_PER_DAY,
    interactiveQueueLimit: validated.AI_INTERACTIVE_QUEUE_LIMIT,
    rateLimitFallbackMs: validated.AI_RATE_LIMIT_FALLBACK_MS,
    rateLimitMaxBackoffMs: validated.AI_RATE_LIMIT_MAX_BACKOFF_MS,
  });
}

export function getSharedAiProvider(environment = process.env) {
  if (!sharedInitialized) {
    sharedProvider = createSharedAiProvider(environment);
    sharedInitialized = true;
  }
  return sharedProvider;
}
