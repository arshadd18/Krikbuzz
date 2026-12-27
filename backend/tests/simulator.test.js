import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulator } from '../src/simulator/simulator.js';

function fakeTimers() {
  const calls = { set: [], clear: [] };
  return {
    calls,
    setIntervalFn(callback, delay) { const handle = { callback, delay }; calls.set.push(handle); return handle; },
    clearIntervalFn(handle) { calls.clear.push(handle); },
  };
}
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
function fakeLogger() { return { errors: [], error(...args) { this.errors.push(args); } }; }

 test('start is idempotent and uses the default interval', () => {
  const timers = fakeTimers();
  const simulator = createSimulator({ persistNextDelivery: async () => {}, ...timers });
  simulator.start(); simulator.start();
  assert.equal(timers.calls.set.length, 1);
  assert.equal(timers.calls.set[0].delay, 3000);
});

test('each scheduled tick calls persistence exactly once', async () => {
  const timers = fakeTimers(); let calls = 0;
  const simulator = createSimulator({ persistNextDelivery: async () => { calls += 1; }, ...timers });
  simulator.start(); await timers.calls.set[0].callback();
  assert.equal(calls, 1);
  await simulator.stop();
});

test('overlapping scheduled ticks are skipped', async () => {
  const timers = fakeTimers(); const gate = deferred(); let calls = 0;
  const simulator = createSimulator({ persistNextDelivery: () => { calls += 1; return gate.promise; }, ...timers });
  simulator.start(); const callback = timers.calls.set[0].callback;
  const first = callback(); const overlapping = callback();
  assert.equal(calls, 1);
  gate.resolve(); await Promise.all([first, overlapping]); await simulator.stop();
});

test('failed tick is logged and the next scheduled tick retries', async () => {
  const timers = fakeTimers(); const logger = fakeLogger(); let calls = 0;
  const simulator = createSimulator({ persistNextDelivery: async () => { calls += 1; if (calls === 1) throw new Error('temporary'); }, logger, ...timers });
  simulator.start(); const callback = timers.calls.set[0].callback;
  await callback(); await callback();
  assert.equal(calls, 2);
  assert.equal(logger.errors.length, 1);
  assert.equal(logger.errors[0][0], 'Simulator delivery failed');
  await simulator.stop();
});

test('stop clears interval once and prevents future deliveries', async () => {
  const timers = fakeTimers(); let calls = 0;
  const simulator = createSimulator({ persistNextDelivery: async () => { calls += 1; }, ...timers });
  simulator.start(); const callback = timers.calls.set[0].callback;
  await simulator.stop(); await simulator.stop(); await callback();
  assert.equal(timers.calls.clear.length, 1);
  assert.equal(calls, 0);
});

test('stop waits for current delivery to finish', async () => {
  const timers = fakeTimers(); const gate = deferred(); let complete = false;
  const simulator = createSimulator({ persistNextDelivery: async () => { await gate.promise; complete = true; }, ...timers });
  simulator.start(); const callback = timers.calls.set[0].callback();
  let stopped = false; const stopping = simulator.stop().then(() => { stopped = true; });
  await Promise.resolve(); assert.equal(stopped, false);
  gate.resolve(); await Promise.all([callback, stopping]);
  assert.equal(complete, true); assert.equal(stopped, true);
});
