import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('System Health & Readiness Endpoints', () => {
  const app = createApp();

  describe('GET /api/v1/system/health', () => {
    it('should return 200 with status ok and uptime info', async () => {
      const res = await request(app).get('/api/v1/system/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
      expect(res.body.timestamp).toBeDefined();
      expect(res.body.version).toBe('0.1.0');
    });
  });

  describe('GET /api/v1/system/readiness', () => {
    it('should return 200 with connected status for MongoDB and Redis', async () => {
      const res = await request(app).get('/api/v1/system/readiness');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
      expect(res.body.components.mongodb.status).toBe('connected');
      expect(res.body.components.redis.status).toBe('connected');
      expect(res.body.components.mongodb.latencyMs).toBeTypeOf('number');
      expect(res.body.components.redis.latencyMs).toBeTypeOf('number');
    });
  });
});
