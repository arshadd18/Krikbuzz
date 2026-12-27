import { z } from 'zod';

export const matchIdSchema = z.string().trim().min(1).max(100);
export const sinceSchema = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative().safe());
