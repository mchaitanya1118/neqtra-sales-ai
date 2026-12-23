import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Redis is treated as down, so the limiter must fall back to in-memory counters
vi.mock('./lib/redis.js', () => ({ getRedisCommandClient: async () => null }));

const { httpRateLimit, keyByApiKeyOrIp, resetLocalRateLimitWindows } = await import(
  './middleware/http-rate-limit.js'
);

function appWith(max: number, keyBy?: typeof keyByApiKeyOrIp) {
  const app = express();
  app.use(httpRateLimit({ name: `t${Math.random()}`, max, windowMs: 60_000, keyBy }));
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
}

describe('httpRateLimit', () => {
  beforeEach(() => resetLocalRateLimitWindows());

  it('allows requests up to the limit, then answers 429 with Retry-After', async () => {
    const app = appWith(2);
    const first = await request(app).get('/ping');
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-remaining']).toBe('1');
    expect((await request(app).get('/ping')).status).toBe(200);
    const blocked = await request(app).get('/ping');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each API key separately', async () => {
    const app = appWith(1, keyByApiKeyOrIp);
    expect((await request(app).get('/ping').set('X-API-Key', 'nq_a')).status).toBe(200);
    expect((await request(app).get('/ping').set('X-API-Key', 'nq_a')).status).toBe(429);
    expect((await request(app).get('/ping').set('X-API-Key', 'nq_b')).status).toBe(200);
  });

  it('hashes API keys instead of keeping them in the counter key', () => {
    const key = keyByApiKeyOrIp({ headers: { 'x-api-key': 'nq_secret' }, ip: '1.2.3.4' } as never);
    expect(key).toMatch(/^key:[0-9a-f]{32}$/);
    expect(key).not.toContain('nq_secret');
  });
});
