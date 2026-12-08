import { effectiveCap } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';

describe('GET /api/health', () => {
  it('returns ok', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});

describe('workspace wiring', () => {
  it('can import @soundoff/shared', () => {
    expect(effectiveCap(5, 100, 10)).toBe(10);
  });
});

describe('reserved paths', () => {
  it('serves the health check at /api/health and not at /healthz', async () => {
    const app = buildApp();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(404);
    await app.close();
  });

  it('refuses to register routes ending in z, which Cloud Run reserves', () => {
    const app = buildApp();
    expect(() => app.get('/readyz', async () => ({}))).toThrow(/Cloud Run reserves/);
    expect(() => app.get('/api/livez/', async () => ({}))).toThrow(/Cloud Run reserves/);
    expect(() => app.get('/api/ready', async () => ({}))).not.toThrow();
  });
});
