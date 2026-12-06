import { z } from 'zod';

export const findingLocationSchema = z.object({
  file: z.string().optional(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  startColumn: z.number().int().positive().optional(),
  endColumn: z.number().int().positive().optional(),
  snippet: z.string().optional(),
  url: z.string().optional(),
  endpoint: z.string().optional(),
  method: z.string().optional(),
});

export const findingEvidenceSchema = z.object({
  sourceCodeContext: z.string().nullable().optional(),
  httpRequest: z
    .object({
      method: z.string(),
      url: z.string(),
      headers: z.record(z.string()).optional(),
      body: z.string().optional(),
    })
    .nullable()
    .optional(),
  httpResponse: z
    .object({
      statusCode: z.number().int(),
      headers: z.record(z.string()).optional(),
      bodySnippet: z.string().optional(),
    })
    .nullable()
    .optional(),
  stackTrace: z.string().nullable().optional(),
  screenshotPath: z.string().nullable().optional(),
});

export const normalizedFindingSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  findingId: z.string().min(1),
  runId: z.string().min(1),
  jobId: z.string().min(1),
  projectId: z.string().min(1),
  tool: z.object({
    name: z.string().min(1),
    version: z.string().optional(),
    ruleId: z.string().min(1),
  }),
  category: z.enum(['SAST', 'DAST', 'SCA', 'FUNCTIONAL', 'PERFORMANCE', 'FUZZ']),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']),
  confidence: z.enum(['CONFIRMED', 'HIGH', 'MEDIUM', 'LOW']),
  fingerprint: z.string().length(64), // SHA-256 hex string
  title: z.string().min(1).max(300),
  description: z.string(),
  location: findingLocationSchema,
  evidence: findingEvidenceSchema,
  remediation: z
    .object({
      summary: z.string(),
      documentationUrl: z.string().url().optional(),
    })
    .optional(),
  taxonomies: z
    .object({
      cwe: z.array(z.string()).optional(),
      cve: z.array(z.string()).optional(),
      owaspTop10: z.array(z.string()).optional(),
    })
    .optional(),
  status: z.enum(['ACTIVE', 'SUPPRESSED', 'FALSE_POSITIVE', 'RESOLVED']),
  createdAt: z.string().datetime(),
});

export type NormalizedFindingInput = z.infer<typeof normalizedFindingSchema>;
