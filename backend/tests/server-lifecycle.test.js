import test from 'node:test';
import assert from 'node:assert/strict';
import { startBackend } from '../src/server-lifecycle.js';

function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
function base(overrides = {}) {
  const events = [];
  const database = { async $connect() { events.push('connect'); }, async $disconnect() { events.push('disconnect'); } };
  const simulator = { start() { events.push('simulator.start'); }, async stop() { events.push('simulator.stop'); } };
  const options = {
    database,
    initializeDemo: async () => { events.push('initialize'); },
    createPersistence: () => { events.push('persistence.create'); return async () => {}; },
    makeSimulator: () => simulator,
    listen: async () => { events.push('listen'); return { close(callback) { events.push('server.close'); callback(); } }; },
    exit: (code) => events.push(`exit:${code}`),
    logger: { error: (...args) => events.push(['error', ...args]) },
    ...overrides,
  };
  return { events, options, simulator };
}

test('startup connects, initializes demo, then starts simulator and HTTP server', async () => {
  const { events, options } = base();
  await startBackend(options);
  assert.deepEqual(events, ['connect', 'initialize', 'persistence.create', 'simulator.start', 'listen']);
});

test('initialization failure disconnects and starts neither simulator nor server', async () => {
  const { events, options } = base({ initializeDemo: async () => { events.push('initialize'); throw new Error('db init failed'); } });
  await assert.rejects(startBackend(options));
  assert.deepEqual(events.map((item) => Array.isArray(item) ? 'error' : item), ['connect', 'initialize', 'error', 'disconnect', 'exit:1']);
});

test('shutdown stops simulator before closing server and disconnecting database', async () => {
  const { events, options } = base();
  const backend = await startBackend(options);
  await backend.shutdown();
  assert.deepEqual(events.slice(-3), ['simulator.stop', 'server.close', 'disconnect']);
});

test('repeated shutdown shares one cleanup sequence', async () => {
  const gate = deferred();
  const { events, options } = base({ makeSimulator: () => ({ start() { events.push('simulator.start'); }, async stop() { events.push('simulator.stop'); await gate.promise; } }) });
  const backend = await startBackend(options);
  const first = backend.shutdown();
  const second = backend.shutdown();
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(events.filter((event) => event === 'simulator.stop').length, 1);
  assert.equal(events.filter((event) => event === 'server.close').length, 1);
  assert.equal(events.filter((event) => event === 'disconnect').length, 1);
});

