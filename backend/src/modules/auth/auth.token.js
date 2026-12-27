import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

export function createAuthToken(userId) {
  return jwt.sign({}, env.JWT_SECRET, {
    subject: userId,
    expiresIn: env.JWT_EXPIRES_IN,
    algorithm: 'HS256',
  });
}

export function readAuthToken(token) {
  const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (typeof payload !== 'object' || typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Invalid token subject');
  }
  return payload.sub;
}

export function toPublicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}
