import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createAuthenticate } from '../src/middleware/auth.middleware.js';
import { errorMiddleware } from '../src/middleware/error.middleware.js';
import { createMatchesService } from '../src/modules/matches/matches.service.js';
import { createSimulationController } from '../src/modules/matches/simulation.controller.js';
import { createSimulationRoutes } from '../src/modules/matches/simulation.routes.js';
import { createSimulationService } from '../src/modules/matches/simulation.service.js';

function createApp({ matchIds = ['demo'] } = {}) {
  const users = new Map([
    ['fan-token', { id: 'fan-1', name: 'Fan', role: 'FAN' }],
    ['admin-token', { id: 'admin-1', name: 'Admin', role: 'ADMIN' }],
  ]);
  const database = {
    user: { async findUnique({ where }) { return [...users.values()].find((user) => user.id === where.id) ?? null; } },
    match: { async findUnique({ where }) { return matchIds.includes(where.id) ? { id: where.id } : null; } },
  };
  const matchesService = createMatchesService(database);
  let simulationCalls = 0;
  const service = createSimulationService(matchesService, {
    async simulateNextDelivery() {
      simulationCalls += 1;
      return { id: 'ball-1', matchId: 'demo', seq: 27 };
    },
  });
  const authenticate = createAuthenticate(database, {
    readToken: (token) => ({ 'fan-token': 'fan-1', 'admin-token': 'admin-1' })[token],
  });
  const app = express();
  app.use('/api/matches', createSimulationRoutes({
    authenticate,
    controller: createSimulationController(service),
  }));
  app.use(errorMiddleware);
  return { app, get simulationCalls() { return simulationCalls; } };
}

test('simulation route requires authentication and rejects FAN users', async () => {
  const harness = createApp();
  const unauthenticated = await request(harness.app).post('/api/matches/demo/simulate');
  const fan = await request(harness.app).post('/api/matches/demo/simulate').set('authorization', 'Bearer fan-token');

  assert.equal(unauthenticated.status, 401);
  assert.equal(fan.status, 403);
  assert.equal(harness.simulationCalls, 0);
});

test('ADMIN can request one delivery through the existing persistence callback', async () => {
  const harness = createApp();
  const response = await request(harness.app)
    .post('/api/matches/demo/simulate')
    .set('authorization', 'Bearer admin-token');

  assert.equal(response.status, 200);
  assert.equal(response.body.ball.seq, 27);
  assert.equal(harness.simulationCalls, 1);
});

test('simulation route returns 404 for an unknown match without running persistence', async () => {
  const harness = createApp();
  const response = await request(harness.app)
    .post('/api/matches/missing/simulate')
    .set('authorization', 'Bearer admin-token');

  assert.equal(response.status, 404);
  assert.equal(response.body.error, 'Match not found');
  assert.equal(harness.simulationCalls, 0);
});

test('known non-demo matches cannot invoke the demo persistence callback', async () => {
  const harness = createApp({ matchIds: ['demo', 'other'] });
  const response = await request(harness.app)
    .post('/api/matches/other/simulate')
    .set('authorization', 'Bearer admin-token');

  assert.equal(response.status, 409);
  assert.equal(harness.simulationCalls, 0);
});
