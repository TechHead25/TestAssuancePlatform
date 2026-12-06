import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Role } from '@assurance/shared';
import { startMongo, stopMongo } from '../helpers/mongo.js';

let app;

beforeAll(async () => {
  process.env.ALLOW_REGISTRATION = 'false'; // must be set before env.js is imported
  const { createApp } = await import('../../src/api/app.js');
  const { createMemoryProducer } = await import('../../src/api/queue.producer.js');
  app = createApp({ producer: createMemoryProducer() });
  await startMongo();
});
afterAll(stopMongo);

describe('ALLOW_REGISTRATION=false', () => {
  it('still lets the first account bootstrap as ADMIN, then closes registration', async () => {
    const first = await request(app).post('/api/auth/register').send({ email: 'owner@x.test', password: 'Passw0rd!', name: 'Owner' });
    expect(first.status).toBe(201);
    expect(first.body.user.role).toBe(Role.ADMIN);

    const second = await request(app).post('/api/auth/register').send({ email: 'random@x.test', password: 'Passw0rd!', name: 'Random' });
    expect(second.status).toBe(403);
    expect(second.body.error.message).toMatch(/disabled/);
  });
});
