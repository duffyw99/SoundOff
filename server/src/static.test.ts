import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'soundoff-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>SoundOff test</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log("hi")');
  writeFileSync(join(dir, 'robots.txt'), 'User-agent: *');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const HTML = { accept: 'text/html,application/xhtml+xml' };

describe('static web app', () => {
  it('serves index.html at the root without caching it', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('SoundOff test');
    expect(res.headers['cache-control']).toBe('no-cache');
    await app.close();
  });

  it('caches fingerprinted assets for a year', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    await app.close();
  });

  it('serves other files without long-term caching', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/robots.txt' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    await app.close();
  });

  it('falls back to index.html for browser navigations to client routes', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/leagues/abc', headers: HTML });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('SoundOff test');
    await app.close();
  });

  it('returns 404 for missing files that are not page navigations', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/missing.js', headers: { accept: '*/*' } });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('never falls back to index.html for API paths', async () => {
    const app = buildApp({ staticDir: dir });
    for (const url of ['/api', '/api/nope']) {
      const res = await app.inject({ method: 'GET', url, headers: HTML });
      expect(res.statusCode, url).toBe(404);
      expect(res.json()).toEqual({ error: 'Not Found' });
    }
    await app.close();
  });

  it('does not fall back for non-GET requests', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'POST', url: '/leagues/abc', headers: HTML });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('does not expose files outside the directory', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({
      method: 'GET',
      url: '/..%2f..%2fetc%2fpasswd',
      headers: { accept: '*/*' },
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.body).not.toContain('root:');
    await app.close();
  });

  it('keeps /api/health working', async () => {
    const app = buildApp({ staticDir: dir });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});

describe('without a static directory', () => {
  it('serves no web app', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/', headers: HTML });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('response headers', () => {
  it('sets nosniff and a referrer policy that lets the YouTube player see the origin', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    await app.close();
  });
});
