import { describe, expect, it } from 'vitest';
import { getLeague } from './leagues';
import { leaveLeague, listMembers, removeMember, setRole } from './members';
import { approvedMember, makeHarness, newRequester, seedLeague } from './testkit';

async function leagueWithTwoMembers() {
  const h = makeHarness();
  const base = await seedLeague(h);
  const sam = await approvedMember(h, base.league, base.inviteToken, base.owner.id, 'Sam');
  const pat = await approvedMember(h, base.league, base.inviteToken, base.owner.id, 'Pat');
  return { h, ...base, sam, pat };
}

describe('listing members', () => {
  it('shows the owner first, then admins, then members by name', async () => {
    const { h, owner, league, sam, pat } = await leagueWithTwoMembers();
    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      role: 'admin',
    });
    const members = await listMembers(h.ctx, pat.userId, league.id);
    expect(members.map((m) => [m.displayName, m.role])).toEqual([
      ['Olivia', 'owner'],
      ['Sam', 'admin'],
      ['Pat', 'member'],
    ]);
  });

  it('is for members only, and pending people cannot see it', async () => {
    const { h, league, inviteToken } = await leagueWithTwoMembers();
    const stranger = await newRequester(h, inviteToken, 'Zed');
    await expect(listMembers(h.ctx, stranger.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('roles', () => {
  it('lets only the owner promote and demote', async () => {
    const { h, owner, league, sam, pat } = await leagueWithTwoMembers();
    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      role: 'admin',
    });
    expect((await getLeague(h.ctx, sam.userId, league.id)).role).toBe('admin');

    // An admin cannot promote anyone, even themselves further or another member.
    await expect(
      setRole(h.ctx, {
        actorId: sam.userId,
        leagueId: league.id,
        userId: pat.userId,
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // An ordinary member cannot either.
    await expect(
      setRole(h.ctx, {
        actorId: pat.userId,
        leagueId: league.id,
        userId: pat.userId,
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      role: 'member',
    });
    expect((await getLeague(h.ctx, sam.userId, league.id)).role).toBe('member');
  });

  it("never changes the owner's role, and only accepts admin or member", async () => {
    const { h, owner, league, sam } = await leagueWithTwoMembers();
    await expect(
      setRole(h.ctx, { actorId: owner.id, leagueId: league.id, userId: owner.id, role: 'member' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    for (const role of ['owner', 'superuser', '', undefined, 3]) {
      await expect(
        setRole(h.ctx, { actorId: owner.id, leagueId: league.id, userId: sam.userId, role }),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
  });

  it('cannot change someone who is not a member', async () => {
    const { h, owner, league, inviteToken } = await leagueWithTwoMembers();
    const pending = await newRequester(h, inviteToken, 'Zed');
    await expect(
      setRole(h.ctx, {
        actorId: owner.id,
        leagueId: league.id,
        userId: pending.userId,
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('removing and leaving', () => {
  it('lets an admin remove a member, who then loses access', async () => {
    const { h, owner, league, sam } = await leagueWithTwoMembers();
    await removeMember(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      block: false,
    });
    await expect(getLeague(h.ctx, sam.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
    expect((await listMembers(h.ctx, owner.id, league.id)).map((m) => m.displayName)).toEqual([
      'Olivia',
      'Pat',
    ]);
  });

  it('does not let a member remove anyone', async () => {
    const { h, league, sam, pat } = await leagueWithTwoMembers();
    await expect(
      removeMember(h.ctx, {
        actorId: sam.userId,
        leagueId: league.id,
        userId: pat.userId,
        block: false,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('lets only the owner remove an admin, and nobody remove the owner', async () => {
    const { h, owner, league, sam, pat } = await leagueWithTwoMembers();
    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: sam.userId,
      role: 'admin',
    });
    await setRole(h.ctx, {
      actorId: owner.id,
      leagueId: league.id,
      userId: pat.userId,
      role: 'admin',
    });

    await expect(
      removeMember(h.ctx, {
        actorId: pat.userId,
        leagueId: league.id,
        userId: sam.userId,
        block: false,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      removeMember(h.ctx, {
        actorId: sam.userId,
        leagueId: league.id,
        userId: owner.id,
        block: false,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      removeMember(h.ctx, {
        actorId: owner.id,
        leagueId: league.id,
        userId: sam.userId,
        block: false,
      }),
    ).resolves.toBeUndefined();
  });

  it('points a person who tries to remove themselves to "leave"', async () => {
    const { h, owner, league } = await leagueWithTwoMembers();
    await expect(
      removeMember(h.ctx, {
        actorId: owner.id,
        leagueId: league.id,
        userId: owner.id,
        block: false,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('lets a member leave, but not the owner', async () => {
    const { h, owner, league, sam } = await leagueWithTwoMembers();
    await leaveLeague(h.ctx, sam.userId, league.id);
    await expect(getLeague(h.ctx, sam.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(leaveLeague(h.ctx, owner.id, league.id)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(leaveLeague(h.ctx, sam.userId, league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});
