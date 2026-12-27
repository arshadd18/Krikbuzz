import { z } from 'zod';

export const predictionBucketLabels = ['0-5', '6-10', '11+'];

export const predictionSubmissionSchema = z.object({
  innings: z.number().int().positive().safe(),
  over: z.number().int().positive().safe(),
  bucket: z.enum(predictionBucketLabels),
}).strict();

export function toPredictionBucket(label) {
  return {
    '0-5': 'ZERO_TO_FIVE',
    '6-10': 'SIX_TO_TEN',
    '11+': 'ELEVEN_PLUS',
  }[label];
}

export function fromPredictionBucket(bucket) {
  return {
    ZERO_TO_FIVE: '0-5',
    SIX_TO_TEN: '6-10',
    ELEVEN_PLUS: '11+',
  }[bucket];
}
