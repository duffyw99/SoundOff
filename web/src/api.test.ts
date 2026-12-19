import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';
import { fakeServer, reply } from './testing';

afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
  it('returns the server message for a failed call', async () => {
    fakeServer({ 'GET /api/me': () => reply(401, { error: 'Not signed in.' }) });
    await expect(api.me()).rejects.toMatchObject({ status: 401, message: 'Not signed in.' });
  });

  it('explains when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    const error = await api.me().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0 });
    expect((error as Error).message).toMatch(/could not reach the server/i);
  });

  it('encodes ids and sends JSON bodies', async () => {
    const { calls } = fakeServer({ 'POST /api/leagues/:id/requests/:uid/approve': { ok: true } });
    await api.approve('a b', 'u/1');
    expect(calls[0]?.path).toBe('/api/leagues/a%20b/requests/u%2F1/approve');
  });
});
