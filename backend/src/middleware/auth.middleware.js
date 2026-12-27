import { requireRole } from './role.middleware.js';

export { requireRole };

export function createAuthenticate(database, { readToken } = {}) {
  if (!database?.user || typeof database.user.findUnique !== 'function') {
    throw new TypeError('database must provide a user lookup');
  }
  if (typeof readToken !== 'function') throw new TypeError('readToken must be a function');

  return async function authenticate(request, response, next) {
    const authorization = request.get?.('authorization') ?? request.headers?.authorization;
    const tokenMatch = typeof authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(authorization) : null;
    if (!tokenMatch) return response.status(401).json({ error: 'Authentication required' });

    let userId;
    try {
      userId = readToken(tokenMatch[1]);
    } catch {
      return response.status(401).json({ error: 'Invalid or expired token' });
    }

    try {
      const user = await database.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, role: true },
      });
      if (!user) return response.status(401).json({ error: 'User no longer exists' });
      request.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
