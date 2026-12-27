import test from 'node:test';
import assert from 'node:assert/strict';
import { errorMiddleware } from '../src/middleware/error.middleware.js';

function responseMock() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('explicit application status codes from 400 through 599 are preserved', () => {
  for (const status of [400, 401, 422, 429, 500, 503, 599]) {
    const response = responseMock();
    errorMiddleware(Object.assign(new Error(`Safe ${status} message`), { status }), {}, response, () => {});
    assert.equal(response.statusCode, status);
    assert.deepEqual(response.body, { error: `Safe ${status} message` });
  }
});

test('validation errors keep their existing 400 response', () => {
  const response = responseMock();
  const error = Object.assign(new Error('validation details'), { name: 'ZodError' });
  errorMiddleware(error, {}, response, () => {});
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.body, { error: 'Invalid request body' });
});

test('unexpected errors remain generic and do not expose internal details', () => {
  const response = responseMock();
  const originalError = console.error;
  console.error = () => {};
  try {
    errorMiddleware(new Error('database password or stack detail'), {}, response, () => {});
  } finally {
    console.error = originalError;
  }
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.body, { error: 'Internal server error' });
});
