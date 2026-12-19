import { describe, expect, it } from 'vitest';
import { DAY } from '../domain/testkit';
import { SETUP_TOKEN, makeApi, ownerWithLeague, visitor } from './testkit';

describe('owner setup', () => {
  it('does not exist unless a setup token is configured', async () => {
    const api = makeApi({ ownerSetupToken: undefined });
    const res = await api
      .browser()
      .post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Olivia' });
    expect(res.status).toBe(404);
  });

  it('refuses a wrong or missing setup code, of any length', async () => {
    const api = makeApi({ rateLimits: { setup: 100, invite: 30, join: 10, recover: 10 } });
    for (const setupToken of [
      'wrong',
      '',
      SETUP_TOKEN.slice(0, -1),
      `${SETUP_TOKEN}x`,
      42,
      undefined,
      null,
    ]) {
      const res = await api.browser().post('/api/setup', { setupToken, displayName: 'Mallory' });
      expect(res.status, JSON.stringify(setupToken)).toBe(401);
    }
    expect(await api.h.ctx.db.list('users')).toHaveLength(0);
  });

  it('creates the owner, signs them in, and shows the recovery token once', async () => {
    const api = makeApi();
    const b = api.browser();
    const res = await b.post('/api/setup', { setupToken: SETUP_TOKEN, displayName: '  Olivia ' });
    expect(res.status).toBe(201);
    expect(res.body.user.displayName).toBe('Olivia');
    expect(res.body.recoveryToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);

    const me = await b.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      isOwner: true,
      canCreateLeagues: true,
      leagues: [],
      requests: [],
    });
  });

  it('works only once, even with the right code', async () => {
    const api = makeApi();
    await api.browser().post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Olivia' });
    const second = await api
      .browser()
      .post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Mallory' });
    expect(second.status).toBe(409);
    expect(await api.h.ctx.db.list('users')).toHaveLength(1);
  });

  it('checks the name', async () => {
    const api = makeApi();
    const res = await api
      .browser()
      .post('/api/setup', { setupToken: SETUP_TOKEN, displayName: '' });
    expect(res.status).toBe(400);
    expect(await api.h.ctx.db.list('users')).toHaveLength(0);
  });

  it('limits repeated guessing of the setup code', async () => {
    const api = makeApi({ rateLimits: { setup: 3, invite: 30, join: 10, recover: 10 } });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (await api.browser().post('/api/setup', { setupToken: `guess-${i}`, displayName: 'x' }))
          .status,
      );
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });
});

describe('who is signed in', () => {
  it('rejects requests with no cookie, a made-up cookie, or a stale one', async () => {
    const api = makeApi();
    const anon = api.browser();
    expect((await anon.get('/api/me')).status).toBe(401);
    expect((await anon.post('/api/leagues', { name: 'X' })).status).toBe(401);
    expect((await anon.get('/api/leagues/l_aaaaaaaaaaaaaaaaaaaaaa')).status).toBe(401);

    const fake = api.browser();
    expect(
      (await fake.get('/api/me', { cookie: 'soundoff_device=not-a-real-token-1234567890' })).status,
    ).toBe(401);
  });

  it('sets a cookie scripts cannot read and other sites cannot send', async () => {
    const api = makeApi();
    const res = await api
      .browser()
      .post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Olivia' });
    const cookie = res.cookies.find((c) => c.name === 'soundoff_device');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.maxAge).toBe(400 * 24 * 60 * 60);
    expect(cookie?.secure).toBeFalsy();

    const secureApi = makeApi({ secureCookies: true });
    const secure = await secureApi
      .browser()
      .post('/api/setup', { setupToken: SETUP_TOKEN, displayName: 'Olivia' });
    expect(secure.cookies.find((c) => c.name === 'soundoff_device')?.secure).toBe(true);
  });

  it('signs out by forgetting the device', async () => {
    const api = makeApi();
    const { owner } = await ownerWithLeague(api);
    const token = owner.deviceCookie as string;
    expect((await owner.post('/api/me/signout')).status).toBe(200);
    expect((await owner.get('/api/me')).status).toBe(401);
    // Even if the old cookie were replayed, it no longer works.
    expect(
      (await api.browser().get('/api/me', { cookie: `soundoff_device=${token}` })).status,
    ).toBe(401);
  });
});

describe('who may create leagues', () => {
  it('is only the app owner by default', async () => {
    const api = makeApi();
    const { owner, inviteToken, leagueId } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);

    expect((await sam.browser.get('/api/me')).body.canCreateLeagues).toBe(false);
    expect((await sam.browser.post('/api/leagues', { name: 'Sam League' })).status).toBe(403);
  });

  it('can be opened to approved members, but never to someone still waiting', async () => {
    const api = makeApi({ leagueCreation: 'members' });
    const { owner, inviteToken, leagueId } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);

    expect((await sam.browser.post('/api/leagues', { name: 'Too early' })).status).toBe(403);
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);
    const created = await sam.browser.post('/api/leagues', { name: 'Sam League' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Sam League', role: 'owner' });
  });

  it('validates the league', async () => {
    const api = makeApi();
    const { owner } = await ownerWithLeague(api);
    expect((await owner.post('/api/leagues', { name: '' })).status).toBe(400);
    expect((await owner.post('/api/leagues', { name: 'X', settings: { rounds: 0 } })).status).toBe(
      400,
    );
    expect((await owner.post('/api/leagues', 'just a string')).status).toBeGreaterThanOrEqual(400);
  });
});

describe('joining a league: two browsers, with approval', () => {
  it('goes from invite link, to waiting, to member', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);

    // A stranger can learn only the league's name from the link.
    const stranger = api.browser();
    const info = await stranger.get(`/api/invites/${inviteToken}`);
    expect(info).toMatchObject({ status: 200, body: { leagueName: 'Friday Picks' } });
    expect(Object.keys(info.body)).toEqual(['leagueName']);
    expect(stranger.deviceCookie).toBeUndefined(); // looking does not create an account

    // They ask to join: a pending request, not access.
    const asked = await stranger.post(`/api/invites/${inviteToken}/requests`, {
      displayName: 'Sam',
    });
    expect(asked.status).toBe(200);
    expect(asked.body).toMatchObject({ status: 'pending', leagueName: 'Friday Picks' });
    expect(asked.body.recoveryToken).toBeDefined();
    expect(stranger.deviceCookie).toBeDefined();

    const waiting = await stranger.get('/api/me');
    expect(waiting.body.leagues).toEqual([]);
    expect(waiting.body.requests).toMatchObject([
      { leagueName: 'Friday Picks', status: 'pending' },
    ]);
    expect((await stranger.get(`/api/leagues/${leagueId}`)).status).toBe(404);
    expect((await stranger.get(`/api/leagues/${leagueId}/members`)).status).toBe(404);
    expect((await stranger.get(`/api/leagues/${leagueId}/requests`)).status).toBe(404);

    // The owner sees the request, and the badge count, and approves it.
    const requests = await owner.get(`/api/leagues/${leagueId}/requests`);
    expect(requests.body).toHaveLength(1);
    expect(requests.body[0]).toMatchObject({ displayName: 'Sam' });
    expect((await owner.get('/api/me')).body.leagues[0].pendingRequests).toBe(1);
    const userId = requests.body[0].userId as string;
    expect((await owner.post(`/api/leagues/${leagueId}/requests/${userId}/approve`)).status).toBe(
      200,
    );

    // Sam is in, as an ordinary member.
    const inside = await stranger.get('/api/me');
    expect(inside.body.leagues).toMatchObject([
      { id: leagueId, name: 'Friday Picks', role: 'member' },
    ]);
    expect(inside.body.requests).toEqual([]);
    const view = await stranger.get(`/api/leagues/${leagueId}`);
    expect(view.status).toBe(200);
    expect(view.body.role).toBe('member');
    expect(view.body.inviteToken).toBeUndefined(); // members cannot see the invite link
    expect((await stranger.get(`/api/leagues/${leagueId}/requests`)).status).toBe(403);
    expect((await stranger.get(`/api/leagues/${leagueId}/members`)).body).toHaveLength(2);
    expect((await owner.get('/api/me')).body.leagues[0].pendingRequests).toBe(0);
  });

  it('does not let a member approve requests', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken, 'Sam');
    const pat = await visitor(api, inviteToken, 'Pat');
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);

    expect(
      (await sam.browser.post(`/api/leagues/${leagueId}/requests/${pat.userId}/approve`)).status,
    ).toBe(403);
    expect(
      (await pat.browser.post(`/api/leagues/${leagueId}/requests/${pat.userId}/approve`)).status,
    ).toBe(404);
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toHaveLength(1);
  });

  it('does not create a second request when the same browser uses the link again', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    const again = await sam.browser.post(`/api/invites/${inviteToken}/requests`, {
      displayName: 'Sam',
    });
    expect(again.body).toMatchObject({ status: 'pending' });
    expect(again.body.recoveryToken).toBeUndefined(); // no new account
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toHaveLength(1);
  });

  it('rejects bad names and bad links, and creates no account', async () => {
    const api = makeApi();
    const { inviteToken } = await ownerWithLeague(api);
    const b = api.browser();
    for (const displayName of ['', '   ', 'x'.repeat(40), '<img>']) {
      expect((await b.post(`/api/invites/${inviteToken}/requests`, { displayName })).status).toBe(
        400,
      );
    }
    expect(
      (await b.post('/api/invites/not-a-real-invite-token-0000/requests', { displayName: 'Sam' }))
        .status,
    ).toBe(404);
    expect((await b.get('/api/invites/not-a-real-invite-token-0000')).status).toBe(404);
    expect((await b.get('/api/invites/..%2f..%2fusers')).status).toBe(404);
    expect(await api.h.ctx.db.list('users')).toHaveLength(1);
    expect(b.deviceCookie).toBeUndefined();
  });

  it('limits how fast one address can send join requests', async () => {
    const api = makeApi({ rateLimits: { setup: 5, invite: 30, join: 4, recover: 10 } });
    const { inviteToken } = await ownerWithLeague(api);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push(
        (await api.browser().post(`/api/invites/${inviteToken}/requests`, { displayName: `P${i}` }))
          .status,
      );
    }
    expect(statuses.slice(0, 4).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(4)).toEqual([429, 429]);
  });
});

describe('blocking', () => {
  it('shows a neutral "declined", keeps them out, and can be undone', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);

    expect((await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/block`)).status).toBe(
      200,
    );
    const me = await sam.browser.get('/api/me');
    expect(me.body.requests).toMatchObject([{ status: 'declined' }]);
    expect(JSON.stringify(me.body)).not.toMatch(/block/i);

    const again = await sam.browser.post(`/api/invites/${inviteToken}/requests`, {
      displayName: 'Sam',
    });
    expect(again.body).toMatchObject({ status: 'declined' });
    expect((await sam.browser.get(`/api/leagues/${leagueId}`)).status).toBe(404);

    expect((await owner.get(`/api/leagues/${leagueId}/blocked`)).body).toMatchObject([
      { userId: sam.userId },
    ]);
    expect(
      (await owner.post(`/api/leagues/${leagueId}/blocked/${sam.userId}/unblock`)).status,
    ).toBe(200);
    const retry = await sam.browser.post(`/api/invites/${inviteToken}/requests`, {
      displayName: 'Sam',
    });
    expect(retry.body).toMatchObject({ status: 'pending' });
  });

  it('can remove and block an existing member in one step', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);

    expect(
      (await owner.delete(`/api/leagues/${leagueId}/members/${sam.userId}?block=true`)).status,
    ).toBe(200);
    expect((await sam.browser.get(`/api/leagues/${leagueId}`)).status).toBe(404);
    expect(
      (await sam.browser.post(`/api/invites/${inviteToken}/requests`, { displayName: 'Sam' })).body
        .status,
    ).toBe('declined');
  });
});

describe('30-day expiry', () => {
  it('hides expired requests, refuses to decide them, and lets the person ask again', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);

    api.h.advance(30 * DAY - 1000);
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toHaveLength(1);

    api.h.advance(1000);
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toEqual([]);
    expect((await owner.get('/api/me')).body.leagues[0].pendingRequests).toBe(0);
    for (const action of ['approve', 'block']) {
      const res = await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/${action}`);
      expect(res.status, action).toBe(410);
    }
    expect((await sam.browser.get('/api/me')).body.requests).toMatchObject([{ status: 'expired' }]);

    const again = await sam.browser.post(`/api/invites/${inviteToken}/requests`, {
      displayName: 'Sam',
    });
    expect(again.body.status).toBe('pending');
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toHaveLength(1);
  });
});

describe('invite links', () => {
  it('are replaced by regenerating, and switched off by revoking', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);

    const fresh = await owner.post(`/api/leagues/${leagueId}/invite/regenerate`);
    expect(fresh.status).toBe(200);
    expect(fresh.body.inviteToken).not.toBe(inviteToken);
    expect((await api.browser().get(`/api/invites/${inviteToken}`)).status).toBe(404);
    expect((await api.browser().get(`/api/invites/${fresh.body.inviteToken}`)).status).toBe(200);

    const revoked = await owner.delete(`/api/leagues/${leagueId}/invite`);
    expect(revoked.body).toEqual({ inviteToken: null });
    expect((await api.browser().get(`/api/invites/${fresh.body.inviteToken}`)).status).toBe(404);
    expect((await owner.get(`/api/leagues/${leagueId}`)).body.inviteToken).toBeNull();
  });

  it('can only be changed by admins', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);
    expect((await sam.browser.post(`/api/leagues/${leagueId}/invite/regenerate`)).status).toBe(403);
    expect((await sam.browser.delete(`/api/leagues/${leagueId}/invite`)).status).toBe(403);
    expect((await api.browser().get(`/api/invites/${inviteToken}`)).status).toBe(200);
  });
});

describe('recovery links', () => {
  it('sign a new browser in, and are replaced when regenerated', async () => {
    const api = makeApi();
    const { owner, ownerId } = await ownerWithLeague(api);
    const regenerated = await owner.post('/api/me/recovery');
    const token = regenerated.body.recoveryToken as string;

    const fresh = api.browser();
    const res = await fresh.post('/api/recover', { token });
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(ownerId);
    expect((await fresh.get('/api/me')).body.isOwner).toBe(true);

    await owner.post('/api/me/recovery'); // replaces it
    expect((await api.browser().post('/api/recover', { token })).status).toBe(404);
  });

  it('work for someone still waiting for approval', async () => {
    const api = makeApi();
    const { inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    const phone = api.browser();
    expect((await phone.post('/api/recover', { token: sam.recoveryToken })).status).toBe(200);
    expect((await phone.get('/api/me')).body.requests).toMatchObject([{ status: 'pending' }]);
  });

  it('reject malformed and unknown tokens, and are rate limited', async () => {
    const api = makeApi({ rateLimits: { setup: 5, invite: 30, join: 10, recover: 3 } });
    const b = api.browser();
    expect((await b.post('/api/recover', { token: 'x' })).status).toBe(404);
    expect((await b.post('/api/recover', { token: 42 })).status).toBe(404);
    expect((await b.post('/api/recover', {})).status).toBe(404);
    expect((await b.post('/api/recover', { token: 'a'.repeat(43) })).status).toBe(429);
  });
});

describe('members and roles', () => {
  it('lets the owner promote, and an admin then approve requests', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken, 'Sam');
    const pat = await visitor(api, inviteToken, 'Pat');
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);

    expect(
      (await owner.put(`/api/leagues/${leagueId}/members/${sam.userId}/role`, { role: 'admin' }))
        .status,
    ).toBe(200);
    expect(
      (await sam.browser.post(`/api/leagues/${leagueId}/requests/${pat.userId}/approve`)).status,
    ).toBe(200);
    expect((await sam.browser.get(`/api/leagues/${leagueId}`)).body.inviteToken).toBeDefined();
    // An admin cannot promote.
    expect(
      (
        await sam.browser.put(`/api/leagues/${leagueId}/members/${pat.userId}/role`, {
          role: 'admin',
        })
      ).status,
    ).toBe(403);
    const members = await owner.get(`/api/leagues/${leagueId}/members`);
    expect(
      members.body.map((m: { displayName: string; role: string }) => [m.displayName, m.role]),
    ).toEqual([
      ['Olivia', 'owner'],
      ['Sam', 'admin'],
      ['Pat', 'member'],
    ]);
  });

  it('lets members leave, but not the owner', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);
    expect((await sam.browser.post(`/api/leagues/${leagueId}/leave`)).status).toBe(200);
    expect((await sam.browser.get(`/api/leagues/${leagueId}`)).status).toBe(404);
    expect((await owner.post(`/api/leagues/${leagueId}/leave`)).status).toBe(409);
  });

  it('applies edits to the league and its settings', async () => {
    const api = makeApi();
    const { owner, leagueId } = await ownerWithLeague(api);
    const res = await owner.patch(`/api/leagues/${leagueId}`, {
      name: 'Renamed',
      settings: { rounds: 12 },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Renamed', settings: { rounds: 12 } });
    expect(
      (await owner.patch(`/api/leagues/${leagueId}`, { settings: { rounds: 0 } })).status,
    ).toBe(400);
  });
});

describe('request safety', () => {
  it('rejects state-changing requests that come from another site', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken);

    const foreign = await owner.post(
      `/api/leagues/${leagueId}/requests/${sam.userId}/approve`,
      undefined,
      {
        origin: 'https://evil.example.com',
        host: 'soundoff.example.com',
      },
    );
    expect(foreign.status).toBe(403);
    expect((await owner.get(`/api/leagues/${leagueId}/requests`)).body).toHaveLength(1); // not approved

    const same = await owner.post(
      `/api/leagues/${leagueId}/requests/${sam.userId}/approve`,
      undefined,
      {
        origin: 'https://soundoff.example.com',
        host: 'soundoff.example.com',
      },
    );
    expect(same.status).toBe(200);
  });

  it('allows reads from anywhere, and requests with no origin header', async () => {
    const api = makeApi();
    const { owner } = await ownerWithLeague(api);
    expect((await owner.get('/api/me', { origin: 'https://evil.example.com' })).status).toBe(200);
  });

  it('refuses a malformed origin', async () => {
    const api = makeApi();
    const { owner, leagueId } = await ownerWithLeague(api);
    expect(
      (
        await owner.post(`/api/leagues/${leagueId}/invite/regenerate`, undefined, {
          origin: 'not a url',
        })
      ).status,
    ).toBe(403);
  });

  it('answers errors as plain JSON with no internals', async () => {
    const api = makeApi();
    const { owner } = await ownerWithLeague(api);
    const bad = await owner.get('/api/leagues/..%2f..%2fx');
    expect(bad.status).toBe(404);
    expect(Object.keys(bad.body)).toEqual(['error']);
    const json = await api
      .browser()
      .post('/api/recover', 'not json at all', { 'content-type': 'application/json' });
    expect(json.status).toBe(400);
    expect(JSON.stringify(json.body)).not.toMatch(/at \w+|node_modules|stack/i);
  });

  it('ignores a body that is not a JSON object', async () => {
    const api = makeApi();
    const { owner } = await ownerWithLeague(api);
    expect((await owner.post('/api/leagues', [1, 2, 3])).status).toBe(400);
  });

  it('keeps the health check working', async () => {
    const api = makeApi();
    const res = await api.browser().get('/api/health');
    expect(res).toMatchObject({ status: 200, body: { status: 'ok' } });
  });
});

describe('simultaneous requests over HTTP', () => {
  it('handles two admins approving the same person at once', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const second = await visitor(api, inviteToken, 'Second');
    await owner.post(`/api/leagues/${leagueId}/requests/${second.userId}/approve`);
    await owner.put(`/api/leagues/${leagueId}/members/${second.userId}/role`, { role: 'admin' });
    const sam = await visitor(api, inviteToken, 'Sam');

    const results = await Promise.all([
      owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`),
      second.browser.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect((await owner.get(`/api/leagues/${leagueId}/members`)).body).toHaveLength(3);
  });
});

describe('rounds', () => {
  const startsAt = (api: ReturnType<typeof makeApi>) => new Date(api.h.nowMs + DAY).toISOString();

  async function world() {
    const api = makeApi();
    const base = await ownerWithLeague(api);
    const sam = await visitor(api, base.inviteToken);
    await base.owner.post(`/api/leagues/${base.leagueId}/requests/${sam.userId}/approve`);
    return { api, ...base, sam };
  }

  it('launches once, and members can then read the rounds', async () => {
    const { api, owner, sam, leagueId } = await world();
    const before = await sam.browser.get(`/api/leagues/${leagueId}/rounds`);
    expect(before.body).toEqual({ launched: false, rounds: [] });

    const launched = await owner.post(`/api/leagues/${leagueId}/launch`, {
      startsAt: startsAt(api),
    });
    expect(launched.status).toBe(201);
    expect(launched.body.rounds).toHaveLength(10);
    const again = await owner.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    expect(again.status).toBe(409);

    const seen = await sam.browser.get(`/api/leagues/${leagueId}/rounds`);
    expect(seen.status).toBe(200);
    expect(seen.body.rounds[0]).toMatchObject({ index: 1, phase: 'scheduled', theme: null });
  });

  it('keeps members and strangers out of the admin actions', async () => {
    const { api, owner, sam, leagueId, inviteToken } = await world();
    await owner.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    const stranger = await visitor(api, inviteToken, 'Zed');

    const launch = (b: typeof sam.browser) =>
      b.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    expect((await launch(sam.browser)).status).toBe(403);
    expect((await launch(stranger.browser)).status).toBe(404);
    expect((await stranger.browser.get(`/api/leagues/${leagueId}/rounds`)).status).toBe(404);
    expect(
      (await sam.browser.patch(`/api/leagues/${leagueId}/rounds/2/theme`, { title: 'X' })).status,
    ).toBe(403);
    expect(
      (await sam.browser.post(`/api/leagues/${leagueId}/rounds/1/advance`, { from: 'submission' }))
        .status,
    ).toBe(403);
    expect((await sam.browser.post(`/api/leagues/${leagueId}/rounds/1/extend`, {})).status).toBe(
      403,
    );
  });

  it('refuses requests with no sign-in or from another site', async () => {
    const { api, owner, leagueId } = await world();
    expect((await api.browser().get(`/api/leagues/${leagueId}/rounds`)).status).toBe(401);
    const cross = await owner.post(
      `/api/leagues/${leagueId}/launch`,
      { startsAt: startsAt(api) },
      { origin: 'https://evil.example' },
    );
    expect(cross.status).toBe(403);
  });

  it('sets a theme and hides it from members until the round opens', async () => {
    const { api, owner, sam, leagueId } = await world();
    await owner.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    const set = await owner.patch(`/api/leagues/${leagueId}/rounds/1/theme`, {
      title: 'Opening night',
    });
    expect(set.status).toBe(200);
    expect(set.body.rounds[0].theme.title).toBe('Opening night');

    const member = await sam.browser.get(`/api/leagues/${leagueId}/rounds`);
    expect(JSON.stringify(member.body)).not.toContain('Opening night');

    api.h.advance(DAY + 1000);
    const opened = await sam.browser.get(`/api/leagues/${leagueId}/rounds`);
    expect(opened.body.rounds[0].theme.title).toBe('Opening night');
    const late = await owner.patch(`/api/leagues/${leagueId}/rounds/1/theme`, { title: 'Late' });
    expect(late.status).toBe(409);
  });

  it('advances and extends', async () => {
    const { api, owner, leagueId } = await world();
    await owner.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    api.h.advance(DAY + 1000);
    const extended = await owner.post(`/api/leagues/${leagueId}/rounds/1/extend`, {
      phase: 'submission',
      to: new Date(api.h.nowMs + 5 * DAY).toISOString(),
    });
    expect(extended.status).toBe(200);
    expect(extended.body.rounds[0].phase).toBe('submission');
    const advanced = await owner.post(`/api/leagues/${leagueId}/rounds/1/advance`, {
      from: 'submission',
    });
    expect(advanced.body.rounds[0].phase).toBe('voting');
    const repeat = await owner.post(`/api/leagues/${leagueId}/rounds/1/advance`, {
      from: 'submission',
    });
    expect(repeat.status).toBe(200);
    expect(repeat.body.rounds[0].version).toBe(advanced.body.rounds[0].version);
  });

  it('locks schedule settings after launch', async () => {
    const { api, owner, leagueId } = await world();
    await owner.post(`/api/leagues/${leagueId}/launch`, { startsAt: startsAt(api) });
    const res = await owner.patch(`/api/leagues/${leagueId}`, { settings: { rounds: 3 } });
    expect(res.status).toBe(409);
  });
});
