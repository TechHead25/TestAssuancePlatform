/** OpenAPI 3 specification served at /api/docs (Swagger UI) and /api/openapi.json. */
import { AdapterType, ErrorCode, Role, RunStatus, Severity } from '@assurance/shared';

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ content: { 'application/json': { schema } } });
const errorResponses = {
  400: { description: 'Validation / SSRF error', ...json(ref('Error')) },
  401: { description: 'Not authenticated', ...json(ref('Error')) },
  403: { description: 'Insufficient role', ...json(ref('Error')) },
  404: { description: 'Not found', ...json(ref('Error')) },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Assurance Orchestrator API',
    version: '1.0.0',
    description:
      'Control plane for the Application Assurance & Security Testing Orchestration Platform. ' +
      'Authenticate with POST /auth/login and click **Authorize** with the returned token.',
  },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', enum: Object.values(ErrorCode) },
              message: { type: 'string' },
              details: { type: 'object' },
            },
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          email: { type: 'string' },
          name: { type: 'string' },
          role: { type: 'string', enum: Object.values(Role) },
        },
      },
      AuthResponse: { type: 'object', properties: { token: { type: 'string' }, user: ref('User') } },
      Target: {
        type: 'object',
        properties: { id: { type: 'string' }, url: { type: 'string' }, label: { type: 'string' }, createdAt: { type: 'string' } },
      },
      Project: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          targets: { type: 'array', items: ref('Target') },
          createdAt: { type: 'string' },
        },
      },
      Finding: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          toolName: { type: 'string' },
          category: { type: 'string' },
          severity: { type: 'string', enum: Object.values(Severity) },
          title: { type: 'string' },
          evidence: { type: 'string' },
          remediation: { type: 'string' },
          ruleId: { type: 'string' },
          location: { type: 'string' },
        },
      },
      RunSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          projectName: { type: 'string' },
          targetUrl: { type: 'string' },
          adapterType: { type: 'string', enum: Object.values(AdapterType) },
          status: { type: 'string', enum: Object.values(RunStatus) },
          attemptCount: { type: 'integer' },
          cancelRequested: { type: 'boolean' },
          severityCounts: { type: 'object', additionalProperties: { type: 'integer' } },
          createdAt: { type: 'string' },
          startedAt: { type: 'string', nullable: true },
          finishedAt: { type: 'string', nullable: true },
        },
      },
      RunDetail: {
        allOf: [
          ref('RunSummary'),
          {
            type: 'object',
            properties: {
              config: { type: 'object' },
              idempotencyKey: { type: 'string' },
              heartbeatAt: { type: 'string', nullable: true },
              timeline: { type: 'array', items: { type: 'object' } },
              logs: { type: 'array', items: { type: 'object' } },
              findings: { type: 'array', items: ref('Finding') },
            },
          },
        ],
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: { tags: ['System'], security: [], summary: 'Liveness + dependency status', responses: { 200: { description: 'OK' } } },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Register (first account becomes ADMIN, others TESTER)',
        requestBody: json({
          type: 'object',
          required: ['email', 'password', 'name'],
          properties: { email: { type: 'string' }, password: { type: 'string', minLength: 8 }, name: { type: 'string' } },
        }),
        responses: { 201: { description: 'Created', ...json(ref('AuthResponse')) }, 409: { description: 'Email taken' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Log in and receive a JWT',
        requestBody: json({
          type: 'object',
          required: ['email', 'password'],
          properties: { email: { type: 'string', example: 'admin@assurance.test' }, password: { type: 'string', example: 'Admin@12345' } },
        }),
        responses: { 200: { description: 'OK', ...json(ref('AuthResponse')) }, 401: errorResponses[401] },
      },
    },
    '/auth/me': { get: { tags: ['Auth'], summary: 'Current user', responses: { 200: { description: 'OK' }, 401: errorResponses[401] } } },
    '/projects': {
      get: { tags: ['Projects'], summary: 'List projects', responses: { 200: { description: 'OK' } } },
      post: {
        tags: ['Projects'],
        summary: 'Create project (ADMIN). Target URLs are SSRF-checked.',
        requestBody: json({
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            targets: { type: 'array', items: { type: 'string' }, example: ['https://example.com'] },
          },
        }),
        responses: { 201: { description: 'Created', ...json({ type: 'object', properties: { project: ref('Project') } }) }, ...errorResponses },
      },
    },
    '/projects/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Projects'], summary: 'Get project', responses: { 200: { description: 'OK' }, 404: errorResponses[404] } },
      delete: { tags: ['Projects'], summary: 'Delete project (ADMIN)', responses: { 204: { description: 'Deleted' }, ...errorResponses } },
    },
    '/projects/{id}/targets': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      post: {
        tags: ['Projects'],
        summary: 'Authorize a target URL (ADMIN, SSRF-checked)',
        requestBody: json({ type: 'object', required: ['url'], properties: { url: { type: 'string' }, label: { type: 'string' } } }),
        responses: { 201: { description: 'Added' }, ...errorResponses },
      },
    },
    '/projects/{id}/targets/{targetId}': {
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'targetId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      delete: { tags: ['Projects'], summary: 'Remove target (ADMIN)', responses: { 200: { description: 'Removed' }, ...errorResponses } },
    },
    '/runs': {
      get: {
        tags: ['Runs'],
        summary: 'List runs',
        parameters: [
          { name: 'projectId', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: Object.values(RunStatus) } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
        ],
        responses: { 200: { description: 'OK' } },
      },
      post: {
        tags: ['Runs'],
        summary: 'Trigger an idempotent test run (TESTER/ADMIN)',
        description: 'Returns 201 for a new run, 200 with the existing run when the idempotencyKey was already used.',
        requestBody: json({
          type: 'object',
          required: ['projectId', 'targetId', 'adapterType', 'idempotencyKey'],
          properties: {
            projectId: { type: 'string' },
            targetId: { type: 'string' },
            adapterType: { type: 'string', enum: Object.values(AdapterType) },
            config: { type: 'object' },
            idempotencyKey: { type: 'string', format: 'uuid' },
          },
        }),
        responses: {
          201: { description: 'Created', ...json({ type: 'object', properties: { run: ref('RunDetail'), created: { type: 'boolean' } } }) },
          200: { description: 'Idempotent replay' },
          ...errorResponses,
        },
      },
    },
    '/runs/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Runs'], summary: 'Run detail incl. timeline, logs, findings', responses: { 200: { description: 'OK', ...json({ type: 'object', properties: { run: ref('RunDetail') } }) } } },
    },
    '/runs/{id}/cancel': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      post: { tags: ['Runs'], summary: 'Cancel a queued or running run', responses: { 200: { description: 'OK' }, 409: { description: 'Already finished' } } },
    },
    '/stats': { get: { tags: ['System'], summary: 'Dashboard metrics', responses: { 200: { description: 'OK' } } } },
  },
};
