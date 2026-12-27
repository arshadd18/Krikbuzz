export function requireRole(...roles) {
  return (request, response, next) => {
    if (!request.user) return response.status(401).json({ error: 'Authentication required' });
    if (!roles.includes(request.user.role)) return response.status(403).json({ error: 'Forbidden' });
    return next();
  };
}
