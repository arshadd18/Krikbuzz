export function errorMiddleware(error, _request, response, _next) {
  if (error.name === 'ZodError') {
    return response.status(400).json({ error: 'Invalid request body' });
  }
  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'Invalid JSON body' });
  }
  if (Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) {
    return response.status(error.status).json({ error: error.message });
  }
  console.error(error);
  return response.status(500).json({ error: 'Internal server error' });
}
