import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { signupSchema, loginSchema } from '../src/modules/auth/auth.validation.js';
import { requireRole } from '../src/middleware/role.middleware.js';

test('signup validation trims name and normalizes email; role assignment is rejected', () => {
  const result = signupSchema.safeParse({ name: '  Arshad  ', email: ' FAN@Example.COM ', password: 'long-password' });
  assert.equal(result.success, true);
  assert.deepEqual(result.data, { name: 'Arshad', email: 'fan@example.com', password: 'long-password' });
  assert.equal(signupSchema.safeParse({ name: 'A', email: 'a@example.com', password: 'long-password', role: 'ADMIN' }).success, false);
});

test('signup and login reject invalid input and password limits', () => {
  assert.equal(signupSchema.safeParse({ name: ' ', email: 'a@example.com', password: 'long-password' }).success, false);
  assert.equal(signupSchema.safeParse({ name: 'A', email: 'bad', password: 'long-password' }).success, false);
  assert.equal(signupSchema.safeParse({ name: 'A', email: 'a@example.com', password: 'short' }).success, false);
  assert.equal(loginSchema.safeParse({ email: 'a@example.com', password: 'x'.repeat(129) }).success, false);
});

test('role middleware responds correctly and accepts explicit allowed roles', () => {
  const middleware = requireRole('ADMIN');
  const makeResponse = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  let response = makeResponse();
  middleware({}, response, () => assert.fail('should reject missing user'));
  assert.equal(response.code, 401);
  response = makeResponse();
  middleware({ user: { role: 'FAN' } }, response, () => assert.fail('should reject fan'));
  assert.equal(response.code, 403);
  let proceeded = false;
  middleware({ user: { role: 'ADMIN' } }, makeResponse(), () => { proceeded = true; });
  assert.equal(proceeded, true);
});

test('jsonwebtoken verifies expiry and signature with explicit allowed algorithm', () => {
  const secret = 'unit-test-secret-value-long-enough';
  const valid = jwt.sign({}, secret, { subject: 'user-123', expiresIn: '1h', algorithm: 'HS256' });
  assert.equal(jwt.verify(valid, secret, { algorithms: ['HS256'] }).sub, 'user-123');
  const expired = jwt.sign({}, secret, { subject: 'user-123', expiresIn: -1, algorithm: 'HS256' });
  assert.throws(() => jwt.verify(expired, secret, { algorithms: ['HS256'] }), { name: 'TokenExpiredError' });
  assert.throws(() => jwt.verify(valid, 'wrong-secret-that-is-long-enough', { algorithms: ['HS256'] }));
});
