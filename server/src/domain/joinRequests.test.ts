import { JOIN_REQUEST_TTL_MS } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import {
  countPending,
  decideRequest,
  listBlocked,
  listPending,
  requestToJoin,
  unblock,
} from './joinRequests';
import { buildMe } from './me';
import { getLeague } from './leagues';
import { removeMember } from './members';
import { resolveDevice } from './users';
import { DAY, approvedMember, makeHarness, newRequester, seedLeague } from './testkit';

describe('asking to join with an invite link', () => {
  it('creates a pending request and a new account, and grants no access', async () => {
    const h = makeHarness();
    const { league, inviteToken } = await seedLeague(h);
    const outcome = await requestToJoin(h.ctx, { inviteToken, displayName: '  Sam  ' });

    expect(outcome).toMatchObject({ status: 'pending', leagueName: 'Friday Picks' });
    expect(outcome.recoveryToken).toBeDefined();
    expect(outcome.newAccount?.deviceToken).toBeDefined();

    const userId = outcome.newAccount?.userId as string;
    expect(await resolveDevice(h.ctx, outcome.newAccount?.deviceToken)).toEqual({
      id: userId,
      displayName: 'Sam',
    });
    // Not a member: cannot see the league.
    await expect(getLeague(h.ctx, userId, league.id)).rejects.toMatchObject({ code: 'not-found' });
    expect(await h.ctx.db.get(`leagues/${league.id}/members/${userId}`)).toBeUndefined();
  });

  it('stores the request for 30 days from now', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    const [request] = await listPending(h.ctx, owner.id, league.id);
    expect(request).toMatchObject({ userId: sam.userId, displayName: 'Sam' });
    expect(
      Date.parse(request?.expiresAt as string) - Date.parse(request?.createdAt as string),
    ).toBe(JOIN_REQUEST_TTL_MS);
  });

  it('rejects an invalid name without creating any account', async () => {
    const h = makeHarness();
    const { inviteToken } = await seedLeague(h);
    for (const displayName of ['', '   ', 'x'.repeat(31), '<script>', undefined, 42]) {
      await expect(requestToJoin(h.ctx, { inviteToken, displayName })).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    expect(await h.ctx.db.list('users')).toHaveLength(1); // only the owner
  });

  it('rejects a bad invite without creating any account', async () => {
    const h = makeHarness();
    await seedLeague(h);
    for (const inviteToken of ['', 'short', '../x', 'a-valid-looking-but-unknown-token']) {
      await expect(requestToJoin(h.ctx, { inviteToken, displayName: 'Sam' })).rejects.toMatchObject(
        {
          code: 'not-found',
        },
      );
    }
    expect(await h.ctx.db.list('users')).toHaveLength(1);
  });

  it('does not duplicate a request when the same browser asks again', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    h.advance(DAY);
    const again = await requestToJoin(h.ctx, {
      inviteToken,
      displayName: 'Sam',
      userId: sam.userId,
    });
    expect(again).toMatchObject({ status: 'pending' });
    expect(again.newAccount).toBeUndefined();
    const pending = await listPending(h.ctx, owner.id, league.id);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.createdAt).toBe('2026-12-10T12:00:00.000Z'); // unchanged: still the first request
  });

  it('tells an existing member they are already in', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    const outcome = await requestToJoin(h.ctx, {
      inviteToken,
      displayName: 'Sam',
      userId: sam.userId,
    });
    expect(outcome).toMatchObject({ status: 'member', leagueId: league.id });
  });

  it('uses the signed-in name, and asks for none, when someone already in one league joins another', async () => {
    const h = makeHarness();
    const first = await seedLeague(h, 'League One');
    const { createLeague } = await import('./leagues');
    const second = await createLeague(h.ctx, first.owner, { name: 'League Two' });
    const sam = await newRequester(h, first.inviteToken, 'Sam');
    for (const displayName of [undefined, '', 'Someone Else']) {
      const outcome = await requestToJoin(h.ctx, {
        inviteToken: second.inviteToken as string,
        displayName,
        userId: sam.userId,
      });
      expect(outcome).toMatchObject({ status: 'pending' });
    }
    const [request] = await listPending(h.ctx, first.owner.id, second.id);
    expect(request).toMatchObject({ userId: sam.userId, displayName: 'Sam' });
    expect(await h.ctx.db.list('users')).toHaveLength(2); // still one account for Sam
  });

  it('lets one person ask to join two leagues', async () => {
    const h = makeHarness();
    const first = await seedLeague(h, 'League One');
    const { createLeague } = await import('./leagues');
    const second = await createLeague(h.ctx, first.owner, { name: 'League Two' });
    const sam = await newRequester(h, first.inviteToken, 'Sam');
    await requestToJoin(h.ctx, {
      inviteToken: second.inviteToken as string,
      displayName: 'Sam',
      userId: sam.userId,
    });
    const me = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(me.requests.map((r) => r.leagueName).sort()).toEqual(['League One', 'League Two']);
  });
});

describe('approving', () => {
  it('turns a pending request into a membership', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');

    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      decision: 'approve',
    });

    expect(await getLeague(h.ctx, sam.userId, league.id)).toMatchObject({ role: 'member' });
    expect(await listPending(h.ctx, owner.id, league.id)).toEqual([]);
    const me = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(me.leagues).toMatchObject([{ id: league.id, name: 'Friday Picks', role: 'member' }]);
    expect(me.requests).toEqual([]); // nothing left waiting
  });

  it('is harmless to repeat', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    const approve = () =>
      decideRequest(h.ctx, {
        adminId: owner.id,
        leagueId: league.id,
        userId: sam.userId,
        decision: 'approve',
      });
    await approve();
    await expect(approve()).resolves.toBeUndefined();
    expect(await h.ctx.db.list(`leagues/${league.id}/members`)).toHaveLength(2);
  });

  it('is refused for people who are not admins of that league', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const member = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    const pending = await newRequester(h, inviteToken, 'Pat');

    await expect(
      decideRequest(h.ctx, {
        adminId: member.userId,
        leagueId: league.id,
        userId: pending.userId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      decideRequest(h.ctx, {
        adminId: pending.userId,
        leagueId: league.id,
        userId: pending.userId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'not-found' }); // a pending person cannot approve themselves
    expect(await listPending(h.ctx, owner.id, league.id)).toHaveLength(1);
  });

  it("is refused for another league's admin", async () => {
    const h = makeHarness();
    const a = await seedLeague(h, 'League A');
    const { createLeague } = await import('./leagues');
    const b = await createLeague(h.ctx, a.owner, { name: 'League B' });
    const sam = await newRequester(h, a.inviteToken, 'Sam');
    // Olivia owns both leagues here, so use a different admin: make Pat an admin of B only.
    const pat = await newRequester(h, b.inviteToken as string, 'Pat');
    await decideRequest(h.ctx, {
      adminId: a.owner.id,
      leagueId: b.id,
      userId: pat.userId,
      decision: 'approve',
    });
    const { setRole } = await import('./members');
    await setRole(h.ctx, {
      actorId: a.owner.id,
      leagueId: b.id,
      userId: pat.userId,
      role: 'admin',
    });

    await expect(
      decideRequest(h.ctx, {
        adminId: pat.userId,
        leagueId: a.league.id,
        userId: sam.userId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it.each([['u_doesnotexistdoesnotexist'], ['../x'], ['']])(
    'rejects the user ID %j',
    async (userId) => {
      const h = makeHarness();
      const { owner, league } = await seedLeague(h);
      await expect(
        decideRequest(h.ctx, {
          adminId: owner.id,
          leagueId: league.id,
          userId,
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'not-found' });
    },
  );
});

describe('blocking', () => {
  it('shows the person a neutral "declined", and stops them asking again from the same browser', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      decision: 'block',
    });

    const me = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(me.requests).toMatchObject([{ leagueName: 'Friday Picks', status: 'declined' }]);
    expect(JSON.stringify(me)).not.toMatch(/block/i); // never says "blocked"

    const again = await requestToJoin(h.ctx, {
      inviteToken,
      displayName: 'Sam',
      userId: sam.userId,
    });
    expect(again).toMatchObject({ status: 'declined' });
    expect(await listPending(h.ctx, owner.id, league.id)).toEqual([]);
    await expect(getLeague(h.ctx, sam.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('is listed for admins, and can be undone', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      decision: 'block',
    });
    expect(await listBlocked(h.ctx, owner.id, league.id)).toMatchObject([
      { userId: sam.userId, displayName: 'Sam' },
    ]);

    await unblock(h.ctx, { adminId: owner.id, leagueId: league.id, userId: sam.userId });
    expect(await listBlocked(h.ctx, owner.id, league.id)).toEqual([]);

    const again = await requestToJoin(h.ctx, {
      inviteToken,
      displayName: 'Sam',
      userId: sam.userId,
    });
    expect(again).toMatchObject({ status: 'pending' });
    expect(await listPending(h.ctx, owner.id, league.id)).toHaveLength(1);
  });

  it('cannot be undone for someone who is not blocked', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    await expect(
      unblock(h.ctx, { adminId: owner.id, leagueId: league.id, userId: sam.userId }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('blocks a removed member when asked, and not otherwise', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    const pat = await approvedMember(h, league, inviteToken, owner.id, 'Pat');

    await removeMember(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      block: true,
    });
    await removeMember(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: pat.userId,
      block: false,
    });

    expect(
      await requestToJoin(h.ctx, { inviteToken, displayName: 'Sam', userId: sam.userId }),
    ).toMatchObject({
      status: 'declined',
    });
    // Pat was only removed, so can ask again.
    expect(
      await requestToJoin(h.ctx, { inviteToken, displayName: 'Pat', userId: pat.userId }),
    ).toMatchObject({
      status: 'pending',
    });
  });

  it('is a conflict to approve what was blocked, and the other way round', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    const pat = await newRequester(h, inviteToken, 'Pat');
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      decision: 'block',
    });
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: pat.userId,
      decision: 'approve',
    });

    await expect(
      decideRequest(h.ctx, {
        adminId: owner.id,
        leagueId: league.id,
        userId: sam.userId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      decideRequest(h.ctx, {
        adminId: owner.id,
        leagueId: league.id,
        userId: pat.userId,
        decision: 'block',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('expiry after 30 days', () => {
  it('keeps a request actionable until the 30 days are up', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    h.advance(JOIN_REQUEST_TTL_MS - 1);
    expect(await listPending(h.ctx, owner.id, league.id)).toHaveLength(1);
    expect(await countPending(h.ctx, league.id)).toBe(1);
    await expect(
      decideRequest(h.ctx, {
        adminId: owner.id,
        leagueId: league.id,
        userId: sam.userId,
        decision: 'approve',
      }),
    ).resolves.toBeUndefined();
  });

  it('removes it from the panel and refuses approval or blocking once expired', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    h.advance(JOIN_REQUEST_TTL_MS);

    expect(await listPending(h.ctx, owner.id, league.id)).toEqual([]);
    expect(await countPending(h.ctx, league.id)).toBe(0);
    for (const decision of ['approve', 'block'] as const) {
      await expect(
        decideRequest(h.ctx, {
          adminId: owner.id,
          leagueId: league.id,
          userId: sam.userId,
          decision,
        }),
      ).rejects.toMatchObject({ code: 'gone' });
    }
    await expect(getLeague(h.ctx, sam.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('tells the requester it expired, and lets them send a fresh request', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    h.advance(31 * DAY);

    const me = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(me.requests).toMatchObject([{ status: 'expired' }]);

    const again = await requestToJoin(h.ctx, {
      inviteToken,
      displayName: 'Sam',
      userId: sam.userId,
    });
    expect(again).toMatchObject({ status: 'pending' });
    const [fresh] = await listPending(h.ctx, owner.id, league.id);
    expect(fresh?.createdAt).toBe(new Date(h.nowMs).toISOString());
    // ...and the fresh one runs its own 30 days.
    h.advance(29 * DAY);
    expect(await listPending(h.ctx, owner.id, league.id)).toHaveLength(1);
  });

  it('does not expire an approved member or a blocked person', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    const pat = await newRequester(h, inviteToken, 'Pat');
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: pat.userId,
      decision: 'block',
    });
    h.advance(400 * DAY);

    expect(await getLeague(h.ctx, sam.userId, league.id)).toMatchObject({ role: 'member' });
    expect(await listBlocked(h.ctx, owner.id, league.id)).toHaveLength(1);
    expect(
      await requestToJoin(h.ctx, { inviteToken, displayName: 'Pat', userId: pat.userId }),
    ).toMatchObject({
      status: 'declined',
    });
  });
});

describe('simultaneous decisions', () => {
  it('end in a consistent state when two admins approve the same request', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const second = await approvedMember(h, league, inviteToken, owner.id, 'Second Admin');
    const { setRole } = await import('./members');
    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: second.userId,
      role: 'admin',
    });
    const sam = await newRequester(h, inviteToken, 'Sam');

    const results = await Promise.allSettled(
      [owner.id, second.userId].map((adminId) =>
        decideRequest(h.ctx, {
          adminId,
          leagueId: league.id,
          userId: sam.userId,
          decision: 'approve',
        }),
      ),
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await getLeague(h.ctx, sam.userId, league.id)).toMatchObject({ role: 'member' });
    expect(
      (await h.ctx.db.list(`leagues/${league.id}/members`)).filter((m) => m.id === sam.userId),
    ).toHaveLength(1);
  });

  it('lets exactly one win when one admin approves and another blocks', async () => {
    for (let run = 0; run < 25; run++) {
      const h = makeHarness();
      const { owner, league, inviteToken } = await seedLeague(h);
      const second = await approvedMember(h, league, inviteToken, owner.id, 'Second Admin');
      const { setRole } = await import('./members');
      await setRole(h.ctx, {
        actorId: owner.id,
        leagueId: league.id,
        userId: second.userId,
        role: 'admin',
      });
      const sam = await newRequester(h, inviteToken, 'Sam');

      const [approve, block] = await Promise.allSettled([
        decideRequest(h.ctx, {
          adminId: owner.id,
          leagueId: league.id,
          userId: sam.userId,
          decision: 'approve',
        }),
        decideRequest(h.ctx, {
          adminId: second.userId,
          leagueId: league.id,
          userId: sam.userId,
          decision: 'block',
        }),
      ]);
      const wins = [approve, block].filter((r) => r.status === 'fulfilled').length;
      expect(wins, `run ${run}`).toBe(1);
      const loser = [approve, block].find((r) => r.status === 'rejected');
      expect(loser).toMatchObject({ reason: { code: 'conflict' } });

      // The state matches whoever won: approved means a member, blocked means no membership.
      const isMember =
        (await h.ctx.db.get(`leagues/${league.id}/members/${sam.userId}`)) !== undefined;
      const blocked = await listBlocked(h.ctx, owner.id, league.id);
      expect(isMember !== (blocked.length === 1), `run ${run}`).toBe(true);
    }
  });
});
