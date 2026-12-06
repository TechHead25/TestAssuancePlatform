import { z } from 'zod';
import { TEST_RUN_STATUS } from '../types/run.types.js';

export const testRunStatusSchema = z.nativeEnum(TEST_RUN_STATUS);

export const createTestRunSchema = z.object({
  targetUrl: z
    .string()
    .trim()
    .url('Target URL must be a valid HTTP or HTTPS URL')
    .refine(
      (url) => {
        try {
          const parsed = new URL(url);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'Target URL must use http or https protocol' }
    ),
  targetBranch: z
    .string()
    .trim()
    .min(1, 'Target branch must not be empty')
    .max(100, 'Branch name too long')
    .optional(),
  targetCommitSha: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{7,40}$/, 'Commit SHA must be a valid git hex hash between 7 and 40 characters')
    .optional(),
  idempotencyKey: z
    .string()
    .trim()
    .min(4, 'Idempotency key must be at least 4 characters')
    .max(128, 'Idempotency key too long')
    .optional(),
  jobType: z
    .literal('ORCHESTRATION_LIFECYCLE_TEST')
    .default('ORCHESTRATION_LIFECYCLE_TEST'),
});

export type CreateTestRunSchema = z.infer<typeof createTestRunSchema>;
