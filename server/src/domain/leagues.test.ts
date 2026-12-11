import { DEFAULT_LEAGUE_SETTINGS } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import { changeInvite, createLeague, getInvite, getLeague, updateLeague } from './leagues';
import { approvedMember, makeHarness, seedLeague } from './testkit';

describe('createLeague', () => {
  it('makes the creator the owner and creates an invite link', async () => {
    const h = makeHarness();
    const { league, owner } = await seedLeague(h);
    expect(league).toMatchObject({
      name: 'Friday Picks',
      role: 'owner',
      settings: DEFAULT_LEAGUE_SETTINGS,
    });
    expect(league.inviteToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(await getInvite(h.ctx, league.inviteToken as string)).toEqual({
      leagueName: 'Friday Picks',
    });
    expect((await getLeague(h.ctx, owner.id, league.id)).role).toBe('owner');
  });

  it('tidies the name and applies settings', async () => {
    const h = makeHarness();
    const { owner } = await seedLeague(h);
    const league = await createLeague(h.ctx, owner, {
      name: '  Road   Trip  ',
      settings: { rounds: 6, songsPerPlayer: 2 },
    });
    expect(league.name).toBe('Road Trip');
    expect(league.settings).toMatchObject({ rounds: 6, songsPerPlayer: 2 });
  });

  it.each([[''], ['   '], [undefined], [42], ['x'.repeat(61)], ['<b>hi</b>']])(
    'rejects the name %j',
    async (name) => {
      const h = makeHarness();
      const { owner } = await seedLeague(h);
      await expect(createLeague(h.ctx, owner, { name })).rejects.toMatchObject({ code: 'invalid' });
    },
  );

  it('rejects invalid settings with a readable message and creates nothing', async () => {
    const h = makeHarness();
    const { owner } = await seedLeague(h);
    await expect(
      createLeague(h.ctx, owner, { name: 'X', settings: { rounds: 0 } }),
    ).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('rounds') });
    expect(await h.ctx.db.list('leagues')).toHaveLength(1); // only the seeded one
  });
});

describe('who can see a league', () => {
  it('shows the invite link to admins but not to ordinary members', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const member = await approvedMember(h, league, inviteToken, owner.id, 'Sam');

    const adminView = await getLeague(h.ctx, owner.id, league.id);
    expect(adminView.inviteToken).toBe(inviteToken);

    const memberView = await getLeague(h.ctx, member.userId, league.id);
    expect(memberView.role).toBe('member');
    expect('inviteToken' in memberView).toBe(false);
  });

  it('answers "not found" to people who are not in the league', async () => {
    const h = makeHarness();
    const { league } = await seedLeague(h);
    await expect(getLeague(h.ctx, 'u_someoneelsesomeoneelse', league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it.each([['../users/x'], ['l_short'], ['x'], ['']])(
    'rejects the malformed league ID %j',
    async (id) => {
      const h = makeHarness();
      const { owner } = await seedLeague(h);
      await expect(getLeague(h.ctx, owner.id, id)).rejects.toMatchObject({ code: 'not-found' });
    },
  );
});

describe('updateLeague', () => {
  it('renames and changes settings, keeping the settings it was not asked to change', async () => {
    const h = makeHarness();
    const { owner, league } = await seedLeague(h);
    await updateLeague(h.ctx, owner.id, league.id, { settings: { rounds: 20 } });
    const updated = await updateLeague(h.ctx, owner.id, league.id, {
      name: 'New Name',
      settings: { votingDays: 6 },
    });
    expect(updated.name).toBe('New Name');
    expect(updated.settings).toMatchObject({ rounds: 20, votingDays: 6 });
  });

  it('refuses invalid changes and leaves the league as it was', async () => {
    const h = makeHarness();
    const { owner, league } = await seedLeague(h);
    await expect(
      updateLeague(h.ctx, owner.id, league.id, { settings: { rounds: 500 } }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect((await getLeague(h.ctx, owner.id, league.id)).settings.rounds).toBe(
      DEFAULT_LEAGUE_SETTINGS.rounds,
    );
  });

  it('needs at least one change', async () => {
    const h = makeHarness();
    const { owner, league } = await seedLeague(h);
    await expect(updateLeague(h.ctx, owner.id, league.id, {})).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  it('is for admins only', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const member = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    await expect(
      updateLeague(h.ctx, member.userId, league.id, { name: 'Hijacked' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('invite links', () => {
  it('stop working the moment they are regenerated, and the new one works', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const fresh = await changeInvite(h.ctx, owner.id, league.id, 'regenerate');
    expect(fresh).not.toBe(inviteToken);
    await expect(getInvite(h.ctx, inviteToken)).rejects.toMatchObject({ code: 'not-found' });
    await expect(getInvite(h.ctx, fresh as string)).resolves.toEqual({
      leagueName: 'Friday Picks',
    });
    expect((await getLeague(h.ctx, owner.id, league.id)).inviteToken).toBe(fresh);
    expect(await h.ctx.db.list('inviteTokens')).toHaveLength(1); // the old one is gone
  });

  it('can be revoked, and turned back on', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    expect(await changeInvite(h.ctx, owner.id, league.id, 'revoke')).toBeNull();
    await expect(getInvite(h.ctx, inviteToken)).rejects.toMatchObject({ code: 'not-found' });
    expect((await getLeague(h.ctx, owner.id, league.id)).inviteToken).toBeNull();
    expect(await h.ctx.db.list('inviteTokens')).toHaveLength(0);

    const again = await changeInvite(h.ctx, owner.id, league.id, 'regenerate');
    await expect(getInvite(h.ctx, again as string)).resolves.toBeDefined();
  });

  it('can only be changed by admins', async () => {
    const h = makeHarness();
    const { owner, league, inviteToken } = await seedLeague(h);
    const member = await approvedMember(h, league, inviteToken, owner.id, 'Sam');
    await expect(changeInvite(h.ctx, member.userId, league.id, 'revoke')).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(getInvite(h.ctx, inviteToken)).resolves.toBeDefined(); // untouched
  });

  it.each([[''], ['short'], ['../x'], ['a'.repeat(300)], ['nope-nope-nope-nope-nope']])(
    'rejects the token %j without revealing anything',
    async (token) => {
      const h = makeHarness();
      await expect(getInvite(h.ctx, token)).rejects.toMatchObject({ code: 'not-found' });
    },
  );
});
