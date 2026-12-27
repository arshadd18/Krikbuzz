import { moderateLocally } from './chat.local-moderation.js';

const DENIAL_REASONS = {
  ABUSE: 'Message contains abusive language',
  THREAT: 'Message contains a threat',
  HATE: 'Message contains hateful content',
  HARMFUL: 'Message contains harmful content',
};

function moderationUnavailable() {
  const error = new Error('Message moderation is temporarily unavailable');
  error.status = 503;
  return error;
}

function parseDecision(raw) {
  if (typeof raw !== 'string') throw moderationUnavailable();

  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    throw moderationUnavailable();
  }

  if (!result || typeof result !== 'object' || Array.isArray(result)) throw moderationUnavailable();
  const keys = Object.keys(result).sort();
  if (typeof result.allowed !== 'boolean') throw moderationUnavailable();

  if (result.allowed) {
    if (keys.length !== 1 || keys[0] !== 'allowed') throw moderationUnavailable();
    return { allowed: true, mode: 'llm' };
  }

  if (keys.length !== 2 || keys[0] !== 'allowed' || keys[1] !== 'category' || !DENIAL_REASONS[result.category]) {
    throw moderationUnavailable();
  }
  return { allowed: false, reason: DENIAL_REASONS[result.category], mode: 'llm' };
}

export function createModerationService({ provider = null } = {}) {
  return {
    async moderate(text) {
      if (!provider || typeof provider.complete !== 'function') return moderateLocally(text);

      let raw;
      try {
        raw = await provider.complete({
          feature: 'moderation',
          priority: 'interactive',
          systemPrompt: 'Moderate the exact fan message in the JSON input. Allow normal cricket discussion, friendly banter, match reactions, and harmless disagreement. Deny clearly abusive, threatening, hateful, or otherwise harmful content. Return only one JSON object: {"allowed":true} for allowed content, or {"allowed":false,"category":"ABUSE"|"THREAT"|"HATE"|"HARMFUL"} for denied content. Do not include a reason or any other fields.',
          userPrompt: JSON.stringify({ text }),
          maxTokens: 60,
        });
      } catch {
        return moderateLocally(text);
      }

      try {
        return parseDecision(raw);
      } catch {
        return moderateLocally(text);
      }
    },
  };
}
