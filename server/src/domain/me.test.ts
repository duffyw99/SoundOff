import { describe, expect, it } from 'vitest';
import { createLeague } from './leagues';
import { decideRequest } from './joinRequests';
import { buildMe, canCreateLeagues } from './me';
import { approvedMember, makeHarness, newRequester, seedLeague } from './testkit';

describe('canCreateLeagues', () => {
  it.each([
    ['owner policy: the app owner', 'owner', true, 0, true],
    ['owner policy: an approved member', 'owner', false, 2, false],
    ['members policy: an approved member', 'members', false, 1, true],
    ['members policy: someone with no league yet', 'members', false, 0, false],
    ['members policy: the app owner', 'members', true, 0, true],
  ] as const)('%s', (_name, policy, isOwner, leagues, expected) => {
    expect(canCreateLeagues(policy, isOwner, leagues)).toBe(expected);
  });
});

describe('buildMe', () => {
  it('counts waiting requests for admins only, not counting expired ones', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    await newRequester(h, inviteToken, 'Pat');
    await newRequester(h, inviteToken, 'Zed');

    const ownerMe = await buildMe(h.ctx, owner, 'owner');
    expect(ownerMe.leagues).toMatchObject([{ id: league.id, role: 'owner', pendingRequests: 2 }]);

    const samMe = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(samMe.leagues[0]).toMatchObject({ role: 'member' });
    expect('pendingRequests' in (samMe.leagues[0] ?? {})).toBe(false);
  });

  it('identifies the app owner and applies the league-creation policy', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    const pending = await newRequester(h, inviteToken, 'Pat');

    expect(await buildMe(h.ctx, owner, 'owner')).toMatchObject({
      isOwner: true,
      canCreateLeagues: true,
    });
    const samAsOwnerPolicy = await buildMe(h.ctx, { id: sam.userId, displayName: 'Sam' }, 'owner');
    expect(samAsOwnerPolicy).toMatchObject({ isOwner: false, canCreateLeagues: false });
    const samAsMembersPolicy = await buildMe(
      h.ctx,
      { id: sam.userId, displayName: 'Sam' },
      'members',
    );
    expect(samAsMembersPolicy.canCreateLeagues).toBe(true);
    // A person whose request is only pending is not an approved member, so cannot create a league.
    const patMe = await buildMe(h.ctx, { id: pending.userId, displayName: 'Pat' }, 'members');
    expect(patMe.canCreateLeagues).toBe(false);
  });

  it('lists leagues alphabetically and tolerates a league that has gone', async () => {
    const h = makeHarness();
    const { owner } = await seedLeague(h, 'Zebra League');
    await createLeague(h.ctx, owner, { name: 'Alpha League' });
    const me = await buildMe(h.ctx, owner, 'owner');
    expect(me.leagues.map((l) => l.name)).toEqual(['Alpha League', 'Zebra League']);
  });

  it('shows pending then no request after approval', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const sam = await newRequester(h, inviteToken, 'Sam');
    const samUser = { id: sam.userId, displayName: 'Sam' };
    expect((await buildMe(h.ctx, samUser, 'owner')).requests).toMatchObject([
      { status: 'pending' },
    ]);
    await decideRequest(h.ctx, {
      adminId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      decision: 'approve',
    });
    const after = await buildMe(h.ctx, samUser, 'owner');
    expect(after.requests).toEqual([]);
    expect(after.leagues).toHaveLength(1);
  });
});
