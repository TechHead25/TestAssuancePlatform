import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { COOKIE_NAMES, ROLES } from '@assurance/config';
import { User } from '../src/models/user.model.js';
import { Organization } from '../src/models/org.model.js';
import { getRedisClient } from '../src/db/redis.js';

describe('Authentication, RBAC & Security Hardening Integration Tests', () => {
  const app = createApp();

  const baseUser = {
    email: 'engineer@assurance.internal',
    password: 'SecurePassword123!',
    fullName: 'Jane Engineer',
    organizationName: 'Primary Org',
  };

  const adminCandidate = {
    email: 'root.admin@assurance.internal',
    password: 'AdminPassword123!',
    fullName: 'Root Administrator',
    organizationName: 'Primary Org',
  };

  // ============================================================================
  // Priority 1: Registration and Administrator Privilege Escalation Tests
  // ============================================================================
  describe('Priority 1: Registration & Administrator Privilege Control', () => {
    it('public registration must assign the least-privileged role (VIEWER) by default', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send(baseUser);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.role).toBe(ROLES.VIEWER);
      expect(res.body.data.user.email).toBe(baseUser.email.toLowerCase());
      expect(res.body.data.accessToken).toBeDefined();

      const dbUser = await User.findOne({ email: baseUser.email.toLowerCase() });
      expect(dbUser).toBeDefined();
      expect(dbUser?.role).toBe(ROLES.VIEWER);
    });

    it('public registration must completely ignore client-supplied privileged role in payload', async () => {
      const maliciousPayload = {
        ...baseUser,
        email: 'priv_escalate@assurance.internal',
        role: ROLES.ADMIN, // Attempting to self-elevate to ADMIN
      };

      const res = await request(app)
        .post('/api/v1/auth/register')
        .send(maliciousPayload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      // Privilege escalation must fail: assigned role is VIEWER
      expect(res.body.data.user.role).toBe(ROLES.VIEWER);

      const dbUser = await User.findOne({ email: maliciousPayload.email.toLowerCase() });
      expect(dbUser?.role).toBe(ROLES.VIEWER);
    });

    it('secure one-time bootstrap successfully creates the initial administrator', async () => {
      const res = await request(app)
        .post('/api/v1/auth/bootstrap-admin')
        .send(adminCandidate);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.role).toBe(ROLES.ADMIN);
      expect(res.body.data.user.email).toBe(adminCandidate.email.toLowerCase());

      const dbAdmin = await User.findOne({ email: adminCandidate.email.toLowerCase() });
      expect(dbAdmin?.role).toBe(ROLES.ADMIN);
    });

    it('one-time bootstrap is permanently locked after initialization (rejects subsequent calls with 409)', async () => {
      // 1. Initial bootstrap succeeds
      const firstRes = await request(app)
        .post('/api/v1/auth/bootstrap-admin')
        .send(adminCandidate);
      expect(firstRes.status).toBe(201);

      // 2. Second attempt with a different admin must be rejected
      const secondCandidate = {
        email: 'second.admin@assurance.internal',
        password: 'AdminPassword456!',
        fullName: 'Second Admin',
        organizationName: 'Primary Org',
      };

      const secondRes = await request(app)
        .post('/api/v1/auth/bootstrap-admin')
        .send(secondCandidate);

      expect(secondRes.status).toBe(409);
      expect(secondRes.body.success).toBe(false);
      expect(secondRes.body.error.code).toBe('CONFLICT');
      expect(secondRes.body.error.message).toContain('permanently disabled');

      // Verify second user was not created
      const dbSecond = await User.findOne({ email: secondCandidate.email.toLowerCase() });
      expect(dbSecond).toBeNull();
    });

    it('atomic one-time initialization under concurrent requests: exactly one succeeds and rest fail with 409', async () => {
      const candidates = [1, 2, 3, 4, 5].map((i) => ({
        email: `concurrent.admin.${i}@assurance.internal`,
        password: `AdminPassword${i}123!`,
        fullName: `Concurrent Admin ${i}`,
        organizationName: `Concurrent Org ${i}`,
      }));

      // Fire 5 concurrent bootstrap requests simultaneously
      const responses = await Promise.all(
        candidates.map((c) => request(app).post('/api/v1/auth/bootstrap-admin').send(c))
      );

      const successResponses = responses.filter((r) => r.status === 201);
      const conflictResponses = responses.filter((r) => r.status === 409);

      // Exactly ONE must succeed with 201
      expect(successResponses.length).toBe(1);
      // All others must be rejected with 409 Conflict
      expect(conflictResponses.length).toBe(4);

      // Verify database contains EXACTLY ONE admin user
      const adminCount = await User.countDocuments({ role: ROLES.ADMIN });
      expect(adminCount).toBe(1);
    });

    it('enforces BOOTSTRAP_TOKEN when configured in environment', async () => {
      const { env } = await import('../src/config/env.js');
      const originalToken = env.BOOTSTRAP_TOKEN;
      env.BOOTSTRAP_TOKEN = 'configured-bootstrap-secret-min16chars';

      try {
        // Attempt without header -> rejected with 401
        const resNoToken = await request(app)
          .post('/api/v1/auth/bootstrap-admin')
          .send({
            email: 'token.admin@assurance.internal',
            password: 'AdminPassword123!',
            fullName: 'Token Admin',
            organizationName: 'Token Org',
          });
        expect(resNoToken.status).toBe(401);
        expect(resNoToken.body.error.code).toBe('AUTHENTICATION_FAILED');

        // Attempt with wrong token -> rejected with 401
        const resWrongToken = await request(app)
          .post('/api/v1/auth/bootstrap-admin')
          .set('x-bootstrap-token', 'wrong-token-value-here')
          .send({
            email: 'token.admin@assurance.internal',
            password: 'AdminPassword123!',
            fullName: 'Token Admin',
            organizationName: 'Token Org',
          });
        expect(resWrongToken.status).toBe(401);

        // Attempt with correct token -> succeeds with 201
        const resValid = await request(app)
          .post('/api/v1/auth/bootstrap-admin')
          .set('x-bootstrap-token', 'configured-bootstrap-secret-min16chars')
          .send({
            email: 'token.admin@assurance.internal',
            password: 'AdminPassword123!',
            fullName: 'Token Admin',
            organizationName: 'Token Org',
          });
        expect(resValid.status).toBe(201);
        expect(resValid.body.data.user.role).toBe(ROLES.ADMIN);
      } finally {
        env.BOOTSTRAP_TOKEN = originalToken;
      }
    });

    it('administrative endpoints reject unauthenticated requests with HTTP 401', async () => {
      const res = await request(app).get('/api/v1/auth/admin/users');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('administrative endpoints reject ordinary users (VIEWER) with HTTP 403', async () => {
      // Register ordinary VIEWER
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const viewerToken = regRes.body.data.accessToken;

      const res = await request(app)
        .get('/api/v1/auth/admin/users')
        .set('Authorization', `Bearer ${viewerToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('lacks permission');
    });

    it('administrative endpoints permit verified ADMIN with HTTP 200', async () => {
      // Bootstrap ADMIN
      const adminRes = await request(app).post('/api/v1/auth/bootstrap-admin').send(adminCandidate);
      const adminToken = adminRes.body.data.accessToken;

      const res = await request(app)
        .get('/api/v1/auth/admin/users')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.users).toBeInstanceOf(Array);
      expect(res.body.data.users.length).toBeGreaterThanOrEqual(1);
    });
  });

  // ============================================================================
  // Priority 2: Authentication and Session Lifecycle Tests
  // ============================================================================
  describe('Priority 2: Session Lifecycle & Concurrency Hardening', () => {
    it('cookie path is scoped to /api/v1/auth', async () => {
      const res = await request(app).post('/api/v1/auth/register').send(baseUser);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      const refreshCookie = cookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      expect(refreshCookie).toBeDefined();
      expect(refreshCookie).toContain('Path=/api/v1/auth');
      expect(refreshCookie).toContain('HttpOnly');
      expect(refreshCookie).toContain('SameSite=Lax');
    });

    it('concurrent refresh requests within grace window succeed without falsely revoking sessions', async () => {
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const cookies = regRes.headers['set-cookie'] as unknown as string[];
      const refreshCookie = cookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      // Dispatch 2 concurrent refresh requests simultaneously with the same cookie
      const [res1, res2] = await Promise.all([
        request(app).post('/api/v1/auth/refresh').set('Cookie', [refreshCookie!]),
        request(app).post('/api/v1/auth/refresh').set('Cookie', [refreshCookie!]),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(res1.body.success).toBe(true);
      expect(res2.body.success).toBe(true);
      expect(res1.body.data.accessToken).toBeDefined();
      expect(res2.body.data.accessToken).toBeDefined();
    });

    it('replay attack outside grace window is detected and invalidates all user sessions', async () => {
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const cookies = regRes.headers['set-cookie'] as unknown as string[];
      const originalCookie = cookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      // Step 1: Legitimate rotation
      const rotateRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [originalCookie!]);
      expect(rotateRes.status).toBe(200);

      const newCookies = rotateRes.headers['set-cookie'] as unknown as string[];
      const validNewCookie = newCookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      // Step 2: Clear the 15-second grace window cache to simulate time lapse / delayed replay
      const redis = getRedisClient();
      const graceKeys = await redis.keys('rt_rot:*');
      for (const k of graceKeys) {
        await redis.del(k);
      }

      // Step 3: Replay old, already-rotated token
      const replayRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [originalCookie!]);

      expect(replayRes.status).toBe(401);
      expect(replayRes.body.error.message).toContain('Revoked session token detected');

      // Step 4: Verify that ALL user sessions were revoked as a consequence of the replay attack
      const followUpRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [validNewCookie!]);

      expect(followUpRes.status).toBe(401);
    });

    it('rejects cross-origin requests on cookie endpoints with CSRF origin validation', async () => {
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const cookies = regRes.headers['set-cookie'] as unknown as string[];
      const refreshCookie = cookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      // Attempt refresh with untrusted external origin
      const csrfRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [refreshCookie!])
        .set('Origin', 'http://malicious-attacker-domain.com');

      expect(csrfRes.status).toBe(403);
      expect(csrfRes.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
    });

    it('rejects invalid, malformed, or expired refresh tokens with 401', async () => {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [`${COOKIE_NAMES.REFRESH_TOKEN}=malformed.jwt.token`]);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTHENTICATION_FAILED');
    });

    it('revokes session on logout and rejects subsequent refresh attempts', async () => {
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const cookies = regRes.headers['set-cookie'] as unknown as string[];
      const refreshCookie = cookies.find((c) => c.startsWith(`${COOKIE_NAMES.REFRESH_TOKEN}=`));

      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', [refreshCookie!]);
      expect(logoutRes.status).toBe(200);

      // Attempt to refresh with logged-out token
      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [refreshCookie!]);
      expect(refreshRes.status).toBe(401);
    });
  });

  // ============================================================================
  // Priority 3: Authorization and Data Boundaries (Multi-Tenancy) Tests
  // ============================================================================
  describe('Priority 3: Multi-Tenancy & Data Isolation', () => {
    it('admin of Organization A cannot access or view users belonging to Organization B', async () => {
      // 1. Create Organization A with Admin A and User A
      const orgA = await Organization.create({ name: 'Organization Alpha', slug: 'org-alpha' });
      const adminA = await User.create({
        email: 'admin.alpha@corp.internal',
        passwordHash: 'dummyHashForTest',
        fullName: 'Alpha Admin',
        role: ROLES.ADMIN,
        organizationId: orgA._id,
      });
      await User.create({
        email: 'user.alpha@corp.internal',
        passwordHash: 'dummyHashForTest',
        fullName: 'Alpha User',
        role: ROLES.VIEWER,
        organizationId: orgA._id,
      });

      // 2. Create Organization B with Admin B and User B
      const orgB = await Organization.create({ name: 'Organization Beta', slug: 'org-beta' });
      await User.create({
        email: 'user.beta@corp.internal',
        passwordHash: 'dummyHashForTest',
        fullName: 'Beta User',
        role: ROLES.VIEWER,
        organizationId: orgB._id,
      });

      // 3. Issue token for Admin A directly using token generator
      const { generateAccessToken } = await import('../src/services/auth.service.js');
      const tokenA = generateAccessToken(adminA).token;

      // 4. Admin A requests /api/v1/auth/admin/users
      const res = await request(app)
        .get('/api/v1/auth/admin/users')
        .set('Authorization', `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const returnedEmails: string[] = res.body.data.users.map((u: { email: string }) => u.email);

      // Admin A must see Alpha users
      expect(returnedEmails).toContain('admin.alpha@corp.internal');
      expect(returnedEmails).toContain('user.alpha@corp.internal');

      // Admin A must NOT see Beta users (strict multi-tenant boundary!)
      expect(returnedEmails).not.toContain('user.beta@corp.internal');
    });

    it('prevents user identity tampering: /api/v1/auth/me resolves from JWT sub claim only', async () => {
      const regRes = await request(app).post('/api/v1/auth/register').send(baseUser);
      const token = regRes.body.data.accessToken;

      // Attacker tries to pass another userId via query parameter or body
      const res = await request(app)
        .get('/api/v1/auth/me?id=666666666666666666666666')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      // Resolved user must strictly match the token's authenticated subject
      expect(res.body.data.user.email).toBe(baseUser.email.toLowerCase());
      expect(res.body.data.user.id).toBe(regRes.body.data.user.id);
    });
  });
});
