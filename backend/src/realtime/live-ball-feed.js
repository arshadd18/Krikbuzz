import { WebSocketServer } from 'ws';

const MATCH_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SEQUENCE_PATTERN = /^(0|[1-9]\d*)$/;

export function parseLiveFeedRequest(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl, 'http://localhost');
  } catch {
    return { error: 'Invalid WebSocket URL' };
  }

  if (url.pathname !== '/ws') return { error: 'Unknown WebSocket endpoint' };
  const matchId = url.searchParams.get('matchId');
  const sinceText = url.searchParams.get('since') ?? '0';
  if (!matchId || !MATCH_ID_PATTERN.test(matchId)) return { error: 'Invalid matchId' };
  if (!SEQUENCE_PATTERN.test(sinceText)) return { error: 'Invalid since' };
  const since = Number(sinceText);
  if (!Number.isSafeInteger(since)) return { error: 'Invalid since' };
  return { matchId, since };
}

function rejectUpgrade(socket, status, message) {
  if (socket.destroyed) return;
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function sendEvent(socket, event, logger) {
  if (socket.readyState !== socket.OPEN) return false;
  try {
    socket.send(JSON.stringify(event), (error) => {
      if (error) {
        logger.error('WebSocket ball send failed:', error);
        socket.terminate();
      }
    });
    return true;
  } catch (error) {
    logger.error('WebSocket ball send failed:', error);
    socket.terminate();
    return false;
  }
}

export function attachLiveBallFeed(server, { database, eventHub, logger = console, WebSocketServerClass = WebSocketServer }) {
  if (!server || typeof server.on !== 'function') throw new TypeError('server must be an HTTP server');
  if (!database?.match || typeof database.match.findUnique !== 'function' || !database.ball || typeof database.ball.findMany !== 'function') {
    throw new TypeError('database must provide match and ball queries');
  }
  if (!eventHub || typeof eventHub.subscribe !== 'function') throw new TypeError('eventHub must support subscribe');

  const webSocketServer = new WebSocketServerClass({ noServer: true });
  const clients = new Set();

  async function replayAndSubscribe(socket, matchId, since) {
    const subscriber = { mode: 'buffering', buffered: [], lastSentSeq: since, closed: false };
    const unsubscribe = eventHub.subscribe(matchId, (event) => {
      if (subscriber.closed) return;
      if (event.type === 'ball' && event.seq <= subscriber.lastSentSeq) return;
      if (subscriber.mode === 'buffering') subscriber.buffered.push(event);
      else {
        if (sendEvent(socket, event, logger) && event.type === 'ball') subscriber.lastSentSeq = event.seq;
      }
    });

    const cleanup = () => {
      if (subscriber.closed) return;
      subscriber.closed = true;
      unsubscribe();
      clients.delete(socket);
    };
    socket.once('close', cleanup);
    socket.once('error', (error) => {
      logger.error('WebSocket client error:', error);
      cleanup();
      socket.terminate();
    });

    try {
      // nextBallSeq is incremented in the same transaction that inserts its ball.
      // Subscribing first means commits after this snapshot are buffered.
      const match = await database.match.findUnique({
        where: { id: matchId },
        select: { nextBallSeq: true },
      });
      if (!match) {
        socket.close(1008, 'Unknown match');
        cleanup();
        return;
      }
      const highWaterSeq = match.nextBallSeq - 1;
      const history = await database.ball.findMany({
        where: { matchId, seq: { gt: since, lte: highWaterSeq } },
        orderBy: { seq: 'asc' },
      });
      if (subscriber.closed) return;

      for (const ball of history) {
        const event = { ...ball, type: 'ball', seq: ball.seq };
        if (event.seq > subscriber.lastSentSeq && sendEvent(socket, event, logger)) {
          subscriber.lastSentSeq = event.seq;
        }
      }

      // No await between draining and changing mode: publish() cannot slip
      // between these operations on the JavaScript event loop.
      const buffered = subscriber.buffered;
      subscriber.buffered = [];
      const bufferedBalls = buffered.filter((event) => event.type === 'ball').sort((left, right) => left.seq - right.seq);
      let ballIndex = 0;
      for (const event of buffered) {
        if (event.type === 'ball') {
          const ball = bufferedBalls[ballIndex++];
          if (ball.seq > highWaterSeq && ball.seq > subscriber.lastSentSeq && sendEvent(socket, ball, logger)) subscriber.lastSentSeq = ball.seq;
        } else sendEvent(socket, event, logger);
      }
      subscriber.mode = 'live';
    } catch (error) {
      logger.error('WebSocket replay failed:', error);
      cleanup();
      if (socket.readyState === socket.OPEN) socket.close(1011, 'Replay failed');
    }
  }

  server.on('upgrade', async (request, socket, head) => {
    const parsed = parseLiveFeedRequest(request.url ?? '');
    if (parsed.error) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    try {
      const match = await database.match.findUnique({ where: { id: parsed.matchId }, select: { id: true } });
      if (!match) {
        rejectUpgrade(socket, 404, 'Not Found');
        return;
      }
      webSocketServer.handleUpgrade(request, socket, head, (client) => {
        clients.add(client);
        void replayAndSubscribe(client, parsed.matchId, parsed.since);
      });
    } catch (error) {
      logger.error('WebSocket connection validation failed:', error);
      rejectUpgrade(socket, 503, 'Service Unavailable');
    }
  });

  server.once('close', () => {
    for (const client of clients) client.terminate();
    webSocketServer.close();
  });

  return {
    webSocketServer,
    close() {
      for (const client of clients) client.close(1001, 'Server shutting down');
      webSocketServer.close();
    },
  };
}
