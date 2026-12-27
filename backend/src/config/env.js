import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('1h'),
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().min(1).optional(),
  AI_MODEL: z.string().min(1).optional(),
  AI_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  AI_INTERACTIVE_QUEUE_LIMIT: z.coerce.number().int().min(1).max(100).default(20),
  AI_COMMENTARY_REQUESTS_PER_DAY: z.coerce.number().int().min(0).max(1000).default(24),
  AI_COMMENTARY_SAMPLE_BOUNDARIES: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  AI_COMMENTARY_SAMPLE_WICKETS: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  AI_COMMENTARY_SAMPLE_OVER_COMPLETIONS: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  AI_RATE_LIMIT_FALLBACK_MS: z.coerce.number().int().min(1000).max(86400000).default(60000),
  AI_RATE_LIMIT_MAX_BACKOFF_MS: z.coerce.number().int().min(1000).max(604800000).default(86400000),
  ADMIN_NAME: z.string().optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(10).optional(),
}).superRefine((value, context) => {
  const aiFields = [value.AI_BASE_URL, value.AI_API_KEY, value.AI_MODEL];
  if (aiFields.some(Boolean) && !aiFields.every(Boolean)) {
    context.addIssue({ code: 'custom', message: 'AI_BASE_URL, AI_API_KEY, and AI_MODEL must be configured together' });
  }
  if (value.AI_RATE_LIMIT_MAX_BACKOFF_MS < value.AI_RATE_LIMIT_FALLBACK_MS) {
    context.addIssue({ code: 'custom', path: ['AI_RATE_LIMIT_MAX_BACKOFF_MS'], message: 'Must be greater than or equal to AI_RATE_LIMIT_FALLBACK_MS' });
  }
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  const problems = result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; ');
  throw new Error(`Invalid environment configuration: ${problems}`);
}
export const env = result.data;
