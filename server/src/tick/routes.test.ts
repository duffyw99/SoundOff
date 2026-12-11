import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { MemoryDb } from '../db/memoryDb';
import { createTickAuthorizer, type TokenVerifier } from './auth';
import { TICK_DOC_PATH, TICK_INTERVAL_MS, type TickState } from './processTick';

const CALLER = 'soundoff-scheduler@example-project.iam.gserviceaccount.com';
const FIXED_NOW = new Date(
  Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / TICK_INTERVAL_MS) * TICK_INTERVAL_MS,
);

const verifier: TokenVerifier = async (token) => {
  if (token === 'good') return { email: CALLER, emailVerified: true };
  if (token === 'other') return { email: 'x@y.iam.gserviceaccount.com', emailVerified: true };
  throw new Error('bad token');
};

function makeApp(settings = { bypass: false, audience: 'https://svc', callerEmail: CALLER }) {
  const db = new MemoryDb();
  const app = buildApp({
    tick: { db, authorize: createTickAuthorizer(settings, verifier), now: () => FIXED_NOW },
  });
  return { app, db };
}

const post = (app: ReturnType<typeof buildApp>, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/internal/tick', headers });

describe('POST /internal/tick', () => {
  it('rejects requests with no token (401) and changes nothing', async () => {
    const { app, db } = makeApp();
    const res = await post(app);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'Unauthorized' });
    expect(await db.get(TICK_DOC_PATH)).toBeUndefined();
    await app.close();
  });

  it('rejects a bad token (401) without saying why', async () => {
    const { app } = makeApp();
    const res = await post(app, { authorization: 'Bearer nope' });
    expect(res.statusCode).toBe(401);
    expect(res.body).not.toMatch(/bad token|signature|expired/i);
    await app.close();
  });

  it('rejects a valid token from the wrong caller (403)', async () => {
    const { app, db } = makeApp();
    const res = await post(app, { authorization: 'Bearer other' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'Forbidden' });
    expect(await db.get(TICK_DOC_PATH)).toBeUndefined();
    await app.close();
  });

  it('answers 503 when not configured, even with a token', async () => {
    const { app } = makeApp({ bypass: false } as never);
    const res = await post(app, { authorization: 'Bearer good' });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('handles a tick from the scheduler and ignores a duplicate in the same slot', async () => {
    const { app, db } = makeApp();
    const first = await post(app, { authorization: 'Bearer good' });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ ok: true, changed: true, count: 1 });

    const second = await post(app, { authorization: 'Bearer good' });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ ok: true, changed: false, count: 1 });
    expect((await db.get<TickState>(TICK_DOC_PATH))?.count).toBe(1);
    await app.close();
  });

  it('makes one change when several identical ticks arrive at the same moment', async () => {
    const { app, db } = makeApp();
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => post(app, { authorization: 'Bearer good' })),
    );
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    expect(responses.filter((r) => r.json().changed)).toHaveLength(1);
    expect((await db.get<TickState>(TICK_DOC_PATH))?.count).toBe(1);
    await app.close();
  });

  it('accepts the content type Cloud Scheduler sends (octet-stream, no body)', async () => {
    const { app } = makeApp();
    const res = await post(app, {
      authorization: 'Bearer good',
      'content-type': 'application/octet-stream',
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('skips authentication in bypass mode (development only)', async () => {
    const { app } = makeApp({ bypass: true } as never);
    const res = await post(app);
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('does not exist as a GET, and never falls back to the web app', async () => {
    const { app } = makeApp({ bypass: true } as never);
    const res = await app.inject({
      method: 'GET',
      url: '/internal/tick',
      headers: { accept: 'text/html' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('is not registered at all unless configured', async () => {
    const app = buildApp();
    expect((await post(app)).statusCode).toBe(404);
    await app.close();
  });

  describe('when the database misbehaves', () => {
    const noWrites = {
      get: async () => undefined,
      set: async () => undefined,
      delete: async () => undefined,
      list: async () => [],
    };
    const authed = { authorization: 'Bearer good' };
    const settings = { bypass: false, audience: 'https://svc', callerEmail: CALLER };

    it('answers 500 without leaking the error when the database throws', async () => {
      const db = {
        ...noWrites,
        transact: async () => {
          throw new Error('secret internal detail');
        },
      };
      const app = buildApp({ tick: { db, authorize: createTickAuthorizer(settings, verifier) } });
      const res = await post(app, authed);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'Internal Server Error' });
      expect(res.body).not.toContain('secret internal detail');
      await app.close();
    });

    it('gives up and answers 500 when the database never responds', async () => {
      const db = { ...noWrites, transact: () => new Promise<never>(() => undefined) };
      const app = buildApp({
        tick: { db, authorize: createTickAuthorizer(settings, verifier), timeoutMs: 50 },
      });
      const started = Date.now();
      const res = await post(app, authed);
      expect(res.statusCode).toBe(500);
      expect(Date.now() - started).toBeLessThan(2_000);
      await app.close();
    });
  });
});
