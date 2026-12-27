import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { createBallEventHub } from '../src/realtime/ball-event-hub.js';
import { attachLiveBallFeed, parseLiveFeedRequest } from '../src/realtime/live-ball-feed.js';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await delay(5);
  }
  throw new Error('Timed out waiting for condition');
}

async function makeHarness({ matches = { demo: { nextBallSeq: 1 } }, balls = {}, beforeBallRead = async () => {} } = {}) {
  const eventHub = createBallEventHub();
  const queries = [];
  const database = {
    match: {
      async findUnique({ where }) {
        const match = matches[where.id];
        return match ? { id: where.id, ...match } : null;
      },
    },
    ball: {
      async findMany(query) {
        queries.push(query);
        await beforeBallRead(query);
        return (balls[query.where.matchId] ?? [])
          .filter((ball) => ball.seq > query.where.seq.gt && ball.seq <= query.where.seq.lte)
          .sort((left, right) => left.seq - right.seq);
      },
    },
  };
  const server = createServer();
  const feed = attachLiveBallFeed(server, { database, eventHub, logger: { error() {} } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    eventHub,
    queries,
    matches,
    balls,
    server,
    feed,
    url: `ws://127.0.0.1:${address.port}/ws`,
    connect(matchId = 'demo', since = 0) {
      return new WebSocket(`${this.url}?matchId=${encodeURIComponent(matchId)}&since=${since}`);
    },
    async close(...clients) {
      for (const client of clients) client.terminate();
      feed.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function receive(client, count) {
  return new Promise((resolve, reject) => {
    const events = [];
    const onError = (error) => { cleanup(); reject(error); };
    const onMessage = (data) => {
      events.push(JSON.parse(data.toString()));
      if (events.length === count) { cleanup(); resolve(events); }
    };
    const cleanup = () => {
      client.off('error', onError);
      client.off('message', onMessage);
    };
    client.on('error', onError);
    client.on('message', onMessage);
  });
}

test('validates match ID and sequence query values', () => {
  assert.deepEqual(parseLiveFeedRequest('/ws?matchId=demo'), { matchId: 'demo', since: 0 });
  assert.deepEqual(parseLiveFeedRequest('/ws?matchId=demo&since=12'), { matchId: 'demo', since: 12 });
  assert.match(parseLiveFeedRequest('/ws?since=0').error, /matchId/);
  assert.match(parseLiveFeedRequest('/ws?matchId=bad%20id').error, /matchId/);
  assert.match(parseLiveFeedRequest('/ws?matchId=demo&since=-1').error, /since/);
  assert.match(parseLiveFeedRequest('/ws?matchId=demo&since=1.2').error, /since/);
  assert.match(parseLiveFeedRequest('/wrong?matchId=demo').error, /endpoint/);
});

test('replays persisted balls in ascending sequence after since', async () => {
  const ball = (seq) => ({ matchId: 'demo', seq, batterRuns: seq, isLegal: true });
  const harness = await makeHarness({ matches: { demo: { nextBallSeq: 5 } }, balls: { demo: [ball(4), ball(2), ball(3), ball(1)] } });
  const client = harness.connect('demo', 1);
  try {
    const eventsPromise = receive(client, 3);
    await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    const events = await eventsPromise;
    assert.deepEqual(events.map((event) => event.seq), [2, 3, 4]);
    assert.ok(events.every((event) => event.type === 'ball'));
    assert.deepEqual(harness.queries[0].orderBy, { seq: 'asc' });
  } finally {
    await harness.close(client);
  }
});

test('delivers live balls to multiple clients without mixing match IDs', async () => {
  const harness = await makeHarness({ matches: { demo: { nextBallSeq: 1 }, other: { nextBallSeq: 1 } } });
  const first = harness.connect('demo');
  const second = harness.connect('demo');
  const other = harness.connect('other');
  try {
    await Promise.all([first, second, other].map((client) => new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); })));
    await waitFor(() => harness.eventHub.subscriberCount('demo') === 2 && harness.eventHub.subscriberCount('other') === 1);
    const firstEvent = receive(first, 1);
    const secondEvent = receive(second, 1);
    const otherEvent = receive(other, 1);
    harness.eventHub.publish({ matchId: 'demo', seq: 1, totalRuns: 4 });
    harness.eventHub.publish({ matchId: 'other', seq: 1, totalRuns: 6 });
    assert.equal((await firstEvent)[0].totalRuns, 4);
    assert.equal((await secondEvent)[0].totalRuns, 4);
    assert.equal((await otherEvent)[0].totalRuns, 6);
  } finally {
    await harness.close(first, second, other);
  }
});

test('broadcasts chat events only to clients subscribed to the same match', async () => {
  const harness = await makeHarness({ matches: { demo: { nextBallSeq: 1 }, other: { nextBallSeq: 1 } } });
  const demoClient = harness.connect('demo');
  const otherClient = harness.connect('other');
  const otherEvents = [];
  otherClient.on('message', (data) => otherEvents.push(JSON.parse(data.toString())));
  try {
    await Promise.all([demoClient, otherClient].map((client) => new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); })));
    await waitFor(() => harness.eventHub.subscriberCount('demo') === 1 && harness.eventHub.subscriberCount('other') === 1);
    const delivered = receive(demoClient, 1);
    harness.eventHub.publishChat({ id: 'chat-1', matchId: 'demo', text: 'Go India', sender: { id: 'fan-1', name: 'Asha' } });
    const event = (await delivered)[0];
    await delay(20);
    assert.deepEqual(event, { type: 'chat', message: { id: 'chat-1', matchId: 'demo', text: 'Go India', sender: { id: 'fan-1', name: 'Asha' } } });
    const commentaryPromise = receive(demoClient, 1);
    harness.eventHub.publishCommentary({ ballId: 'ball-1', matchId: 'demo', seq: 1, commentary: 'Asha to Mira: 1 team run.' });
    assert.deepEqual((await commentaryPromise)[0], {
      type: 'commentary',
      commentary: { ballId: 'ball-1', matchId: 'demo', seq: 1, commentary: 'Asha to Mira: 1 team run.' },
    });
    assert.deepEqual(otherEvents, []);
  } finally {
    await harness.close(demoClient, otherClient);
  }
});

test('buffers a ball committed during replay and sends it after history without loss or duplication', async () => {
  const replayStarted = deferred();
  const allowReplayToFinish = deferred();
  const firstBall = { matchId: 'demo', seq: 1, batterRuns: 1, isLegal: true };
  const committedDuringReplay = { matchId: 'demo', seq: 2, batterRuns: 4, isLegal: true };
  const matches = { demo: { nextBallSeq: 2 } };
  const balls = { demo: [firstBall] };
  const harness = await makeHarness({
    matches,
    balls,
    beforeBallRead: async () => {
      replayStarted.resolve();
      await allowReplayToFinish.promise;
    },
  });
  const client = harness.connect('demo');
  try {
    const eventsPromise = receive(client, 2);
    await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    await replayStarted.promise;
    assert.equal(harness.eventHub.subscriberCount('demo'), 1);
    // Model a committed delivery after the high-water snapshot but before history returns.
    balls.demo.push(committedDuringReplay);
    matches.demo.nextBallSeq = 3;
    harness.eventHub.publish(committedDuringReplay);
    allowReplayToFinish.resolve();
    const events = await eventsPromise;
    assert.deepEqual(events.map((event) => event.seq), [1, 2]);
    assert.deepEqual(events.map((event) => event.type), ['ball', 'ball']);
  } finally {
    allowReplayToFinish.resolve();
    await harness.close(client);
  }
});

test('rejects an unknown match during the WebSocket handshake', async () => {
  const harness = await makeHarness({ matches: {} });
  const client = harness.connect('missing');
  try {
    const status = await new Promise((resolve, reject) => {
      client.once('unexpected-response', (_request, response) => resolve(response.statusCode));
      client.once('error', reject);
    });
    assert.equal(status, 404);
  } finally {
    await harness.close(client);
  }
});

test('removes disconnected clients from the event hub', async () => {
  const harness = await makeHarness();
  const client = harness.connect();
  try {
    await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    await waitFor(() => harness.eventHub.subscriberCount('demo') === 1);
    client.close();
    await waitFor(() => harness.eventHub.subscriberCount('demo') === 0);
  } finally {
    await harness.close(client);
  }
});
