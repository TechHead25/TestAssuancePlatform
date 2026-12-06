import { z } from 'zod';

export const componentHealthSchema = z.object({
  status: z.enum(['connected', 'disconnected', 'degraded']),
  latencyMs: z.number().nonnegative().optional(),
  message: z.string().optional(),
});

export const readinessStatusSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  timestamp: z.string().datetime(),
  version: z.string(),
  components: z.object({
    mongodb: componentHealthSchema,
    redis: componentHealthSchema,
  }),
});

export const livenessStatusSchema = z.object({
  status: z.literal('ok'),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string().datetime(),
  version: z.string(),
});
