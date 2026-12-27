import 'dotenv/config';
import { z } from 'zod';
import { aiEnvFields, validateAiEnvRelationships } from './ai-env.js';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('1h'),
  CORS_ORIGIN: z.string().optional(),
  ...aiEnvFields,
  ADMIN_NAME: z.string().optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(10).optional(),
}).superRefine(validateAiEnvRelationships);

const result = envSchema.safeParse(process.env);
if (!result.success) {
  const problems = result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; ');
  throw new Error(`Invalid environment configuration: ${problems}`);
}
export const env = result.data;
