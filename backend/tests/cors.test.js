import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createCorsMiddleware } from '../src/middleware/cors.middleware.js';

function createTestApp(corsOrigin) {
  const app = express();
  app.use(createCorsMiddleware(corsOrigin));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  return app;
}

test('allows configured production frontend origin and local dev origin', async () => {
  const app = createTestApp('https://krikbuzz-live.pages.dev/');

  const prod = await request(app).get('/api/health').set('Origin', 'https://krikbuzz-live.pages.dev');
  assert.equal(prod.status, 200);
  assert.equal(prod.headers['access-control-allow-origin'], 'https://krikbuzz-live.pages.dev');

  const local = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
  assert.equal(local.status, 200);
  assert.equal(local.headers['access-control-allow-origin'], 'http://localhost:5173');
});

test('handles OPTIONS preflight for allowed origins and omits header for disallowed origins', async () => {
  const app = createTestApp('https://krikbuzz-live.pages.dev');

  const preflight = await request(app).options('/api/health').set('Origin', 'https://krikbuzz-live.pages.dev');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'https://krikbuzz-live.pages.dev');
  assert.match(preflight.headers['access-control-allow-headers'], /Authorization/);

  const disallowed = await request(app).get('/api/health').set('Origin', 'https://evil.example');
  assert.equal(disallowed.status, 200);
  assert.equal(disallowed.headers['access-control-allow-origin'], undefined);
});
