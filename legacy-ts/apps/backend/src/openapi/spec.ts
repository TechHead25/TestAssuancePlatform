export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'End-to-End Application Assurance and Security Testing Platform API',
    version: '0.1.0',
    description:
      'Backend REST API for orchestrating security scanning, functional tests, finding normalization, and quality gates.',
  },
  servers: [
    {
      url: 'http://localhost:4000/api/v1',
      description: 'Local Development Server',
    },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Provide your short-lived access JWT token here.',
      },
    },
    schemas: {
      UserSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          role: { type: 'string', enum: ['ADMIN', 'ENGINEER', 'AUDITOR', 'VIEWER'] },
          organizationId: { type: 'string' },
          isActive: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      RegisterPayload: {
        type: 'object',
        required: ['email', 'password', 'fullName', 'organizationName'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          fullName: { type: 'string', minLength: 2 },
          organizationName: { type: 'string', minLength: 2 },
        },
      },
      LoginPayload: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
      },
      AuthResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: {
            type: 'object',
            properties: {
              user: { $ref: '#/components/schemas/UserSummary' },
              accessToken: { type: 'string' },
              expiresIn: { type: 'number' },
            },
          },
        },
      },
      LivenessResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'ok' },
          uptimeSeconds: { type: 'number' },
          timestamp: { type: 'string', format: 'date-time' },
          version: { type: 'string' },
        },
      },
      ReadinessResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ready', 'not_ready'] },
          timestamp: { type: 'string', format: 'date-time' },
          version: { type: 'string' },
          components: {
            type: 'object',
            properties: {
              mongodb: {
                type: 'object',
                properties: {
                  status: { type: 'string', enum: ['connected', 'disconnected'] },
                  latencyMs: { type: 'number' },
                },
              },
              redis: {
                type: 'object',
                properties: {
                  status: { type: 'string', enum: ['connected', 'disconnected'] },
                  latencyMs: { type: 'number' },
                },
              },
            },
          },
        },
      },
      ProjectSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          repositoryUrl: { type: 'string' },
          defaultBranch: { type: 'string' },
          targetWhitelist: { type: 'array', items: { type: 'string' } },
          organizationId: { type: 'string' },
          createdByUserId: { type: 'string' },
          isArchived: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateProjectPayload: {
        type: 'object',
        required: ['name', 'repositoryUrl', 'targetWhitelist'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          description: { type: 'string', maxLength: 500 },
          repositoryUrl: { type: 'string', format: 'uri' },
          defaultBranch: { type: 'string', default: 'main' },
          targetWhitelist: {
            type: 'array',
            items: { type: 'string' },
            description: 'Authorized hostnames/origins for scanning (e.g. localhost, staging.example.com)',
          },
        },
      },
      UpdateProjectPayload: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          repositoryUrl: { type: 'string' },
          defaultBranch: { type: 'string' },
          targetWhitelist: { type: 'array', items: { type: 'string' } },
          isArchived: { type: 'boolean' },
        },
      },
      TestRunSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          organizationId: { type: 'string' },
          triggeredByUserId: { type: 'string' },
          status: {
            type: 'string',
            enum: ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'],
          },
          jobType: { type: 'string' },
          targetUrl: { type: 'string' },
          targetBranch: { type: 'string' },
          targetCommitSha: { type: 'string' },
          progress: { type: 'number', minimum: 0, maximum: 100 },
          currentStep: { type: 'string' },
          workerId: { type: 'string' },
          attemptCount: { type: 'number' },
          maxAttempts: { type: 'number' },
          failureReason: { type: 'string' },
          failureDetails: { type: 'object' },
          idempotencyKey: { type: 'string' },
          timestamps: {
            type: 'object',
            properties: {
              queuedAt: { type: 'string', format: 'date-time' },
              startedAt: { type: 'string', format: 'date-time' },
              completedAt: { type: 'string', format: 'date-time' },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateTestRunPayload: {
        type: 'object',
        required: ['targetUrl'],
        properties: {
          targetUrl: { type: 'string', format: 'uri' },
          targetBranch: { type: 'string' },
          targetCommitSha: { type: 'string' },
          idempotencyKey: { type: 'string' },
        },
      },
    },
  },
  paths: {
    '/system/health': {
      get: {
        summary: 'System Liveness Check',
        tags: ['System'],
        responses: {
          '200': {
            description: 'Application process is alive',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/LivenessResponse' },
              },
            },
          },
        },
      },
    },
    '/system/readiness': {
      get: {
        summary: 'System Readiness Check',
        tags: ['System'],
        description: 'Checks connectivity to MongoDB and Redis dependencies.',
        responses: {
          '200': {
            description: 'All system dependencies are healthy and ready',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReadinessResponse' },
              },
            },
          },
          '503': {
            description: 'One or more system dependencies are unavailable',
          },
        },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new user and organization',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/RegisterPayload' },
            },
          },
        },
        responses: {
          '201': {
            description: 'User registered and session created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '409': { description: 'User already exists' },
        },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Log in with email and password',
        tags: ['Authentication'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginPayload' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Authenticated successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '401': { description: 'Invalid email or password' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate refresh token and issue new access token',
        tags: ['Authentication'],
        responses: {
          '200': {
            description: 'Tokens rotated successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '401': { description: 'Missing, revoked, or expired refresh token' },
        },
      },
    },
    '/auth/logout': {
      post: {
        summary: 'Log out and revoke current session refresh token',
        tags: ['Authentication'],
        responses: {
          '200': { description: 'Logged out successfully' },
        },
      },
    },
    '/auth/me': {
      get: {
        summary: 'Get current authenticated user profile',
        tags: ['Authentication'],
        security: [{ BearerAuth: [] }],
        responses: {
          '200': {
            description: 'Current user profile',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        user: { $ref: '#/components/schemas/UserSummary' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/auth/bootstrap-admin': {
      post: {
        summary: 'One-time system administrator initialization',
        tags: ['Authentication', 'Administration'],
        description:
          'Provisions the initial root administrator. Can only be invoked when zero administrators exist in the database.',
        parameters: [
          {
            in: 'header',
            name: 'x-bootstrap-token',
            required: false,
            schema: { type: 'string' },
            description: 'Optional environment bootstrap token',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/RegisterPayload' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Initial administrator bootstrapped successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '409': { description: 'System already initialized. Bootstrap permanently locked.' },
        },
      },
    },
    '/auth/admin/users': {
      get: {
        summary: 'List users in the authenticated administrator organization',
        tags: ['Administration'],
        security: [{ BearerAuth: [] }],
        responses: {
          '200': {
            description: 'List of users within organization',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        users: {
                          type: 'array',
                          items: { $ref: '#/components/schemas/UserSummary' },
                        },
                        total: { type: 'number' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Authentication required' },
          '403': { description: 'Forbidden. Requires ADMIN role.' },
        },
      },
    },
    '/projects': {
      get: {
        summary: 'List projects in organization',
        tags: ['Projects'],
        security: [{ BearerAuth: [] }],
        responses: {
          '200': {
            description: 'List of projects',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { type: 'array', items: { $ref: '#/components/schemas/ProjectSummary' } },
                  },
                },
              },
            },
          },
          '401': { description: 'Authentication required' },
        },
      },
      post: {
        summary: 'Create a new project',
        tags: ['Projects'],
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateProjectPayload' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Project created successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/ProjectSummary' },
                  },
                },
              },
            },
          },
          '400': { description: 'Validation error' },
          '401': { description: 'Authentication required' },
          '403': { description: 'Forbidden. Requires ADMIN or ENGINEER role.' },
          '409': { description: 'Project name already exists' },
        },
      },
    },
    '/projects/{id}': {
      get: {
        summary: 'Get project by ID',
        tags: ['Projects'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Project details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/ProjectSummary' },
                  },
                },
              },
            },
          },
          '404': { description: 'Project not found' },
        },
      },
      patch: {
        summary: 'Update project configuration',
        tags: ['Projects'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateProjectPayload' },
            },
          },
        },
        responses: {
          '200': { description: 'Project updated' },
          '404': { description: 'Project not found' },
        },
      },
      delete: {
        summary: 'Archive project',
        tags: ['Projects'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Project archived' },
          '404': { description: 'Project not found' },
        },
      },
    },
    '/projects/{id}/runs': {
      post: {
        summary: 'Trigger asynchronous test run',
        tags: ['Test Runs'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateTestRunPayload' },
            },
          },
        },
        responses: {
          '202': {
            description: 'Test run enqueued in BullMQ broker',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/TestRunSummary' },
                  },
                },
              },
            },
          },
          '400': { description: 'Target not whitelisted or validation error' },
          '404': { description: 'Project not found' },
        },
      },
    },
    '/runs': {
      get: {
        summary: 'List test runs',
        tags: ['Test Runs'],
        security: [{ BearerAuth: [] }],
        responses: {
          '200': {
            description: 'List of test runs',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { type: 'array', items: { $ref: '#/components/schemas/TestRunSummary' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/runs/{id}': {
      get: {
        summary: 'Get test run details',
        tags: ['Test Runs'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Test run details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/TestRunSummary' },
                  },
                },
              },
            },
          },
          '404': { description: 'Test run not found' },
        },
      },
    },
    '/runs/{id}/cancel': {
      post: {
        summary: 'Cancel an active or queued test run',
        tags: ['Test Runs'],
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Cancellation initiated' },
          '400': { description: 'Run is already in terminal state' },
          '404': { description: 'Test run not found' },
        },
      },
    },
  },
};
