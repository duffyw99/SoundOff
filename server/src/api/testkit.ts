import type { LightMyRequestResponse } from 'fastify';
import { randomToken } from '../auth/tokens';
import { buildApp } from '../app';
import { makeHarness } from '../domain/testkit';
import type { ApiOptions } from './options';
import { DEVICE_COOKIE } from './session';

/**
 * A setup code made fresh for each test run. It is generated, not written out, so that no
 * credential-looking text lives in the repository for secret scanners to flag.
 */
export const SETUP_TOKEN = randomToken(18);

export interface ApiResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests inspect many different shapes
  body: any;
  headers: LightMyRequestResponse['headers'];
  cookies: LightMyRequestResponse['cookies'];
}

/** An app on an in-memory database, plus "browsers" that each keep their own cookies. */
export function makeApi(overrides: Partial<ApiOptions> = {}) {
  const h = makeHarness();
  const app = buildApp({
    api: {
      ctx: h.ctx,
      leagueCreation: 'owner',
      ownerSetupToken: SETUP_TOKEN,
      secureCookies: false,
      ...overrides,
    },
  });

  function browser() {
    const jar = new Map<string, string>();
    async function request(
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<ApiResult> {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
      const res = await app.inject({
        method,
        url,
        ...(body === undefined ? {} : { payload: body as object }),
        headers: { ...(cookie ? { cookie } : {}), ...headers },
      });
      for (const c of res.cookies) {
        if (c.value === '') jar.delete(c.name);
        else jar.set(c.name, c.value);
      }
      let parsed: unknown;
      try {
        parsed = res.body ? res.json() : undefined;
      } catch {
        parsed = res.body;
      }
      return { status: res.statusCode, body: parsed, headers: res.headers, cookies: res.cookies };
    }
    return {
      get: (url: string, headers?: Record<string, string>) =>
        request('GET', url, undefined, headers),
      post: (url: string, body?: unknown, headers?: Record<string, string>) =>
        request('POST', url, body, headers),
      put: (url: string, body?: unknown) => request('PUT', url, body),
      patch: (url: string, body?: unknown) => request('PATCH', url, body),
      delete: (url: string, body?: unknown) => request('DELETE', url, body),
      /** The device token this browser currently holds, if any. */
      get deviceCookie() {
        return jar.get(DEVICE_COOKIE);
      },
      clearCookies: () => jar.clear(),
    };
  }

  return { app, h, browser };
}

export type Browser = ReturnType<ReturnType<typeof makeApi>['browser']>;

/** The app owner, signed in, with one league. */
export async function ownerWithLeague(api: ReturnType<typeof makeApi>) {
  const owner = api.browser();
  const setup = await owner.post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Olivia' });
  if (setup.status !== 201) throw new Error(`setup failed: ${setup.status}`);
  const created = await owner.post('/api/leagues', { name: 'Friday Picks' });
  if (created.status !== 201) throw new Error(`create league failed: ${created.status}`);
  return {
    owner,
    ownerId: setup.body.user.id as string,
    leagueId: created.body.id as string,
    inviteToken: created.body.inviteToken as string,
  };
}

/** A visitor in a new browser who has used the invite link and is waiting for approval. */
export async function visitor(api: ReturnType<typeof makeApi>, inviteToken: string, name = 'Sam') {
  const b = api.browser();
  const res = await b.post(`/api/invites/${inviteToken}/requests`, { displayName: name });
  if (res.status !== 200) throw new Error(`request failed: ${res.status}`);
  const me = await b.get('/api/me');
  return {
    browser: b,
    userId: me.body.user.id as string,
    recoveryToken: res.body.recoveryToken as string,
  };
}
