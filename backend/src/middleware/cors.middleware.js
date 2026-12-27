const DEFAULT_LOCAL_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function normalizeOrigin(origin) {
  return typeof origin === 'string' ? origin.trim().replace(/\/+$/, '') : '';
}

export function parseAllowedOrigins(corsOrigin) {
  const configured = typeof corsOrigin === 'string'
    ? corsOrigin.split(',').map(normalizeOrigin).filter(Boolean)
    : [];
  return new Set([...DEFAULT_LOCAL_ORIGINS, ...configured]);
}

export function createCorsMiddleware(corsOrigin) {
  const allowedOrigins = parseAllowedOrigins(corsOrigin);

  return function corsMiddleware(request, response, next) {
    const origin = normalizeOrigin(request.headers?.origin);
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (request.method === 'OPTIONS') return response.status(204).end();
    } else if (request.method === 'OPTIONS') {
      return response.status(204).end();
    }
    return next();
  };
}
