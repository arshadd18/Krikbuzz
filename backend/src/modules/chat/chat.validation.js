import { z } from 'zod';

export const chatMessageSchema = z.object({
  text: z.string().trim().min(1).max(500),
}).strict();

function queryInteger(defaultValue, minimum, maximum) {
  return z.preprocess(
    (value) => value === undefined ? String(defaultValue) : value,
    z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(minimum).max(maximum).safe()),
  );
}

export const chatHistoryQuerySchema = z.object({
  limit: queryInteger(50, 1, 100),
  offset: queryInteger(0, 0, 100000),
});
