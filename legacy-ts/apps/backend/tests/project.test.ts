import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/models/user.model.js';
import { Organization } from '../src/models/org.model.js';
import { Project } from '../src/models/project.model.js';
import { ROLES } from '@assurance/config';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';

const app = createApp();

function generateAuthToken(user: { _id: any; email: string; role: string; organizationId: any }): string {
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      orgId: user.organizationId.toString(),
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '15m' }
  );
}

describe('Project Management & Multi-Tenancy Integration Tests', () => {
  let orgA: any;
  let orgB: any;
  let adminUserA: any;
  let engineerUserA: any;
  let viewerUserA: any;
  let adminUserB: any;
  let engineerUserB: any;
  let tokenAdminA: string;
  let tokenEngineerA: string;
  let tokenViewerA: string;
  let tokenAdminB: string;
  let tokenEngineerB: string;

  beforeEach(async () => {
    await Project.deleteMany({});
    await User.deleteMany({});
    await Organization.deleteMany({});

    // Create Org A and Org B
    orgA = await Organization.create({ name: 'Organization Alpha', slug: 'org-alpha' });
    orgB = await Organization.create({ name: 'Organization Beta', slug: 'org-beta' });

    // Users for Org A
    adminUserA = await User.create({
      email: 'admin@alpha.test',
      passwordHash: 'dummy_hash',
      fullName: 'Admin Alpha',
      role: ROLES.ADMIN,
      organizationId: orgA._id,
    });
    engineerUserA = await User.create({
      email: 'engineer@alpha.test',
      passwordHash: 'dummy_hash',
      fullName: 'Engineer Alpha',
      role: ROLES.ENGINEER,
      organizationId: orgA._id,
    });
    viewerUserA = await User.create({
      email: 'viewer@alpha.test',
      passwordHash: 'dummy_hash',
      fullName: 'Viewer Alpha',
      role: ROLES.VIEWER,
      organizationId: orgA._id,
    });

    // Users for Org B
    adminUserB = await User.create({
      email: 'admin@beta.test',
      passwordHash: 'dummy_hash',
      fullName: 'Admin Beta',
      role: ROLES.ADMIN,
      organizationId: orgB._id,
    });
    engineerUserB = await User.create({
      email: 'engineer@beta.test',
      passwordHash: 'dummy_hash',
      fullName: 'Engineer Beta',
      role: ROLES.ENGINEER,
      organizationId: orgB._id,
    });

    tokenAdminA = generateAuthToken(adminUserA);
    tokenEngineerA = generateAuthToken(engineerUserA);
    tokenViewerA = generateAuthToken(viewerUserA);
    tokenAdminB = generateAuthToken(adminUserB);
    tokenEngineerB = generateAuthToken(engineerUserB);
  });

  it('allows ENGINEER to create a new project with authorized target whitelist', async () => {
    const res = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`)
      .send({
        name: 'Alpha Core Web API',
        description: 'Microservice assurance test repository',
        repositoryUrl: 'https://github.com/alpha-org/core-web',
        defaultBranch: 'main',
        targetWhitelist: ['api.alpha.staging.com', 'localhost:3000'],
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Alpha Core Web API');
    expect(res.body.data.targetWhitelist).toEqual(['api.alpha.staging.com', 'localhost:3000']);
    expect(res.body.data.organizationId).toBe(orgA._id.toString());
    expect(res.body.data.isArchived).toBe(false);
  });

  it('rejects project creation by VIEWER role with HTTP 403', async () => {
    const res = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenViewerA}`)
      .send({
        name: 'Unauthorized Project',
        repositoryUrl: 'https://github.com/alpha-org/unauthorized',
        targetWhitelist: ['staging.example.com'],
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects duplicate active project names within the same organization', async () => {
    await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`)
      .send({
        name: 'Duplicate Project',
        repositoryUrl: 'https://github.com/alpha-org/p1',
        targetWhitelist: ['target.example.com'],
      });

    const res = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`)
      .send({
        name: 'Duplicate Project',
        repositoryUrl: 'https://github.com/alpha-org/p2',
        targetWhitelist: ['target.example.com'],
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PROJECT_NAME_EXISTS');
  });

  it('strictly enforces multi-tenant organization boundaries (Org B cannot view or modify Org A project)', async () => {
    // Engineer A creates a project in Org A
    const createRes = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`)
      .send({
        name: 'Secret Alpha Project',
        repositoryUrl: 'https://github.com/alpha-org/secret',
        targetWhitelist: ['secret.alpha.internal'],
      });

    expect(createRes.status).toBe(201);
    const projectIdA = createRes.body.data.id;

    // Engineer B attempts to get Project A
    const getResB = await request(app)
      .get(`/api/v1/projects/${projectIdA}`)
      .set('Authorization', `Bearer ${tokenEngineerB}`);

    expect(getResB.status).toBe(404);
    expect(getResB.body.error.code).toBe('PROJECT_NOT_FOUND');

    // Engineer B attempts to update Project A
    const updateResB = await request(app)
      .patch(`/api/v1/projects/${projectIdA}`)
      .set('Authorization', `Bearer ${tokenEngineerB}`)
      .send({ name: 'Tampered Name' });

    expect(updateResB.status).toBe(404);

    // Admin B attempts to delete/archive Project A -> returns 404 because Org B cannot see it
    const deleteResB = await request(app)
      .delete(`/api/v1/projects/${projectIdA}`)
      .set('Authorization', `Bearer ${tokenAdminB}`);

    expect(deleteResB.status).toBe(404);

    // Engineer A attempts to delete Project A -> returns 403 (Forbidden: requires ADMIN role)
    const deleteResEngineerA = await request(app)
      .delete(`/api/v1/projects/${projectIdA}`)
      .set('Authorization', `Bearer ${tokenEngineerA}`);

    expect(deleteResEngineerA.status).toBe(403);

    // Engineer B lists projects -> should be empty
    const listResB = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerB}`);

    expect(listResB.status).toBe(200);
    expect(listResB.body.data).toHaveLength(0);

    // Engineer A lists projects -> sees their project
    const listResA = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`);

    expect(listResA.status).toBe(200);
    expect(listResA.body.data).toHaveLength(1);
    expect(listResA.body.data[0].id).toBe(projectIdA);
  });

  it('allows ADMIN to archive a project and excludes it from standard list', async () => {
    const createRes = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`)
      .send({
        name: 'Project to Archive',
        repositoryUrl: 'https://github.com/alpha-org/archivable',
        targetWhitelist: ['archive.internal'],
      });

    const projectId = createRes.body.data.id;

    // Archive project using Admin A token
    const archiveRes = await request(app)
      .delete(`/api/v1/projects/${projectId}`)
      .set('Authorization', `Bearer ${tokenAdminA}`);

    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.isArchived).toBe(true);

    // Standard list excludes archived
    const listActive = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenEngineerA}`);

    expect(listActive.body.data).toHaveLength(0);

    // List with includeArchived=true returns archived
    const listAll = await request(app)
      .get('/api/v1/projects?includeArchived=true')
      .set('Authorization', `Bearer ${tokenEngineerA}`);

    expect(listAll.body.data).toHaveLength(1);
    expect(listAll.body.data[0].isArchived).toBe(true);
  });
});
