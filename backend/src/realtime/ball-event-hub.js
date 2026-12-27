export function createBallEventHub() {
  const listenersByMatch = new Map();

  function subscribe(matchId, listener) {
    let listeners = listenersByMatch.get(matchId);
    if (!listeners) {
      listeners = new Set();
      listenersByMatch.set(matchId, listeners);
    }
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) listenersByMatch.delete(matchId);
    };
  }

  function publish(ball) {
    const listeners = listenersByMatch.get(ball.matchId);
    if (!listeners) return;
    const event = { ...ball, type: 'ball', seq: ball.seq };
    for (const listener of [...listeners]) listener(event);
  }

  function publishChat(message) {
    const listeners = listenersByMatch.get(message.matchId);
    if (!listeners) return;
    const event = { type: 'chat', message };
    for (const listener of [...listeners]) listener(event);
  }

  function publishCommentary(commentary) {
    const listeners = listenersByMatch.get(commentary.matchId);
    if (!listeners) return;
    const event = { type: 'commentary', commentary };
    for (const listener of [...listeners]) listener(event);
  }

  return {
    subscribe,
    publish,
    publishChat,
    publishCommentary,
    subscriberCount(matchId) {
      return listenersByMatch.get(matchId)?.size ?? 0;
    },
  };
}

export const matchEventHub = createBallEventHub();
