import { signupSchema, loginSchema } from './auth.validation.js';
import { createUser, loginUser } from './auth.service.js';

function handleError(error, response, next) {
  if (error.name === 'ZodError') {
    return response.status(400).json({ error: 'Invalid request body', details: error.issues.map(({ path, message }) => ({ path, message })) });
  }
  return next(error);
}

export async function signup(request, response, next) {
  try {
    const input = signupSchema.parse(request.body);
    const result = await createUser(input);
    response.status(201).json(result);
  } catch (error) { handleError(error, response, next); }
}

export async function login(request, response, next) {
  try {
    const input = loginSchema.parse(request.body);
    response.json(await loginUser(input));
  } catch (error) { handleError(error, response, next); }
}
