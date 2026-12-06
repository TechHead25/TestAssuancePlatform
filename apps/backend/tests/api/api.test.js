import dns from 'node:dns';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { AdapterType, ErrorCode, Role, RunStatus } from '@assurance/shared';
import { createApp } from '../../src/api/app.js';
import { createMemoryProducer } from '../../src/api/queue.producer.js';
import { TestRun } from '../../src/models/TestRun.model.js';
import { clearMongo, startMongo, stopMongo } from '../helpers/mongo.js';

const PUBLIC_IP = '93.184.216.34';
let app;
let producer;

/** Mock DNS so tests never hit the network: *.public.test → public IP. */
function mockDns(map = {}) {
  return vi.spyOn(dns.promises, 'lookup').mockImplementation(async (host) => {
    if (host in map) return [{ address: map[host], family: map[host].includes(':') ? 6 : 4 }];
    if (host.endsWith('.public.test') || host === 'example.com') return [{ address: PUBLIC_IP, family: 4 }];
    const err = new Error('ENOTFOUND');
    err.code = 'ENOTFOUND';
    throw err;
  });
}

async function register(email, name = 'User') {
  const res = await request(app).post('/api/auth/register').send({ email, password: 'Passw0rd!', name });
  return res.body;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(() => {
  producer = createMemoryProducer();
  app = createApp({ producer });
  mockDns();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await clearMongo();
});

describe('auth & RBAC', () => {
  it('first user becomes ADMIN, later users TESTER', async () => {
    const a = await register('a@x.test');
    const b = await register('b@x.test');
    expect(a.user.role).toBe(Role.ADMIN);
    expect(b.user.role).toBe(Role.TESTER);
  });

  it('rejects bad credentials and missing tokens', async () => {
    await register('a@x.test');
    const bad = await request(app).post('/api/auth/login').send({ email: 'a@x.test', password: 'wrong-pass' });
    expect(bad.status).toBe(401);
    const noTok = await request(app).get('/api/projects');
    expect(noTok.status).toBe(401);
    const badTok = await request(app).get('/api/projects').set('Authorization', 'Bearer abc.def.ghi');
    expect(badTok.status).toBe(401);
  });

  it('only ADMIN can create projects', async () => {
    await register('admin@x.test');
    const tester = await register('t@x.test');
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${tester.token}`)
      .send({ name: 'Nope' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });
});

describe('SSRF protection', () => {
  let admin;
  let projectId;
  beforeEach(async () => {
    admin = await register('admin@x.test');
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: 'Shop', targets: ['https://shop.public.test'] });
    projectId = res.body.project.id;
  });

  it.each([
    'http://127.0.0.1',
    'http://127.0.0.1:8080/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5',
    'http://172.16.3.4',
    'http://192.168.1.1',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://0.0.0.0',
  ])('blocks %s with HTTP 400', async (url) => {
    const res = await request(app)
      .post(`/api/projects/${projectId}/targets`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ url });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.SSRF_BLOCKED);
  });

  it('blocks hostnames that resolve to private IPs', async () => {
    vi.restoreAllMocks();
    mockDns({ 'internal.evil.test': '10.1.2.3' });
    const res = await request(app)
      .post(`/api/projects/${projectId}/targets`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ url: 'https://internal.evil.test' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.SSRF_BLOCKED);
  });

  it('blocks private IPs during project creation too', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: 'Bad', targets: ['http://127.0.0.1'] });
    expect(res.status).toBe(400);
  });

  it('rejects non-http schemes', async () => {
    const res = await request(app)
      .post(`/api/projects/${projectId}/targets`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ url: 'file:///etc/passwd' });
    expect(res.status).toBe(400);
  });

  it('re-checks DNS at run creation (DNS rebinding)', async () => {
    const project = (await request(app).get(`/api/projects/${projectId}`).set('Authorization', `Bearer ${admin.token}`)).body.project;
    vi.restoreAllMocks();
    mockDns({ 'shop.public.test': '127.0.0.1' }); // DNS now points at loopback
    const res = await request(app)
      .post('/api/runs')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ projectId, targetId: project.targets[0].id, adapterType: AdapterType.PLAYWRIGHT, idempotencyKey: crypto.randomUUID() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.SSRF_BLOCKED);
    expect(producer.jobs.size).toBe(0);
  });
});

describe('idempotent runs & cancellation', () => {
  let admin;
  let tester;
  let project;
  beforeEach(async () => {
    admin = await register('admin@x.test');
    tester = await register('tester@x.test');
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: 'Shop', targets: ['https://shop.public.test'] });
    project = res.body.project;
  });

  const runBody = (key) => ({
    projectId: project.id,
    targetId: project.targets[0].id,
    adapterType: AdapterType.PLAYWRIGHT,
    idempotencyKey: key,
  });

  it('returns the existing run with 200 on retry and enqueues once', async () => {
    const key = crypto.randomUUID();
    const first = await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(key));
    const second = await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(key));
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.run.id).toBe(first.body.run.id);
    expect(second.body.created).toBe(false);
    expect(await TestRun.countDocuments()).toBe(1);
    expect(producer.jobs.size).toBe(1);
  });

  it('handles concurrent duplicate submissions', async () => {
    const key = crypto.randomUUID();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(key))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(new Set(results.map((r) => r.body.run.id)).size).toBe(1);
    expect(await TestRun.countDocuments()).toBe(1);
  });

  it('rejects reuse of a key for a different request', async () => {
    const key = crypto.randomUUID();
    await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(key));
    const res = await request(app)
      .post('/api/runs')
      .set('Authorization', `Bearer ${tester.token}`)
      .send({ ...runBody(key), adapterType: AdapterType.TRIVY });
    expect(res.status).toBe(409);
  });

  it('cancels a queued run immediately and refuses to cancel twice', async () => {
    const created = await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(crypto.randomUUID()));
    const id = created.body.run.id;
    const c1 = await request(app).post(`/api/runs/${id}/cancel`).set('Authorization', `Bearer ${tester.token}`);
    expect(c1.status).toBe(200);
    expect(c1.body.run.status).toBe(RunStatus.CANCELLED);
    const c2 = await request(app).post(`/api/runs/${id}/cancel`).set('Authorization', `Bearer ${tester.token}`);
    expect(c2.status).toBe(409);
  });

  it('flags cancelRequested on a running run', async () => {
    const created = await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(crypto.randomUUID()));
    const id = created.body.run.id;
    await TestRun.updateOne({ _id: id }, { status: RunStatus.RUNNING, attemptToken: 'tok' });
    const res = await request(app).post(`/api/runs/${id}/cancel`).set('Authorization', `Bearer ${tester.token}`);
    expect(res.body.run.status).toBe(RunStatus.RUNNING);
    expect(res.body.run.cancelRequested).toBe(true);
  });

  it('serves run lists, details, stats and OpenAPI docs', async () => {
    await request(app).post('/api/runs').set('Authorization', `Bearer ${tester.token}`).send(runBody(crypto.randomUUID()));
    const list = await request(app).get('/api/runs').set('Authorization', `Bearer ${tester.token}`);
    expect(list.body.runs).toHaveLength(1);
    expect(list.body.runs[0].projectName).toBe('Shop');
    const stats = await request(app).get('/api/stats').set('Authorization', `Bearer ${tester.token}`);
    expect(stats.body.runsByStatus.QUEUED).toBe(1);
    const spec = await request(app).get('/api/openapi.json');
    expect(spec.body.openapi).toBe('3.0.3');
    const docs = await request(app).get('/api/docs/');
    expect(docs.status).toBe(200);
  });
});

describe('ZAP / k6 run guardrails', () => {
  let tester;
  let project;
  beforeEach(async () => {
    const admin = await register('admin@x.test');
    tester = await register('tester@x.test');
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: 'Shop', targets: ['https://shop.public.test'] });
    project = res.body.project;
  });
  const post = (adapterType, config) =>
    request(app)
      .post('/api/runs')
      .set('Authorization', `Bearer ${tester.token}`)
      .send({ projectId: project.id, targetId: project.targets[0].id, adapterType, idempotencyKey: crypto.randomUUID(), config });

  it('rejects k6 and active ZAP without ownership confirmation', async () => {
    for (const [type, config] of [[AdapterType.K6, { vus: 5 }], [AdapterType.ZAP, { mode: 'full' }]]) {
      const res = await post(type, config);
      expect(res.status).toBe(400);
      expect(res.body.error.details).toMatchObject({ confirmOwnership: 'required' });
    }
    expect(producer.jobs ?? []).toHaveLength(0);
  });

  it('allows a ZAP baseline without confirmation and derives run timeouts server-side', async () => {
    const zap = await post(AdapterType.ZAP, { mode: 'baseline', spiderMinutes: 2, timeoutMs: 1 });
    expect(zap.status).toBe(201);
    expect((await TestRun.findById(zap.body.run.id)).config.timeoutMs).toBe(5 * 60_000);

    const k6 = await post(AdapterType.K6, { confirmOwnership: true, durationSec: 30 });
    expect(k6.status).toBe(201);
    expect((await TestRun.findById(k6.body.run.id)).config.timeoutMs).toBe(150_000);

    const pw = await post(AdapterType.PLAYWRIGHT, { timeoutMs: 24 * 3_600_000 });
    expect((await TestRun.findById(pw.body.run.id)).config.timeoutMs).toBe(20 * 60_000);
  });
});
