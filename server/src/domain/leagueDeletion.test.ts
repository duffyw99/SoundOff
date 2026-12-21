import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS } from '@soundoff/shared';
import { getLeague, deleteLeague } from './leagues';
import { getInvite } from './leagues';
import { listRounds } from './rounds';
import { submitSong } from './submissions';
import { buildMe } from './me';
import { paths } from './paths';
import { newRequester } from './testkit';
import { launchedLeague, link } from './submissionsKit';

/** Every place a league's data can live, for checking nothing is left behind. */
async function leftovers(w: Awaited<ReturnType<typeof launchedLeague>>) {
  const { db } = w.h.ctx;
  const id = w.league.id;
  const found: string[] = [];
  const check = async (path: string) => {
    for (const d of await db.list(path)) found.push(`${path}/${d.id}`);
  };
  await check(paths.members(id));
  await check(paths.joinRequests(id));
  await check(paths.rounds(id));
  for (let i = 1; i <= 10; i++) {
    await check(paths.entries(id, i));
    await check(paths.claims(id, i));
  }
  for (const u of [{ userId: w.owner.id }, w.sam, w.pat]) {
    await check(paths.memberships(u.userId));
    await check(paths.myRequests(u.userId));
  }
  if (await db.get(paths.league(id))) found.push('league doc');
  if (await db.get(paths.invite(w.league.inviteToken as string))) found.push('invite');
  return found;
}

describe('deleteLeague', () => {
  it('removes the league, its members, rounds, songs, requests and invite', async () => {
    const w = await launchedLeague();
    await submitSong(w.h.ctx, w.sam.userId, w.league.id, '1', { link: link('aaaaaaaaaa1') });
    await submitSong(w.h.ctx, w.pat.userId, w.league.id, '1', { link: link('bbbbbbbbbb2') });
    const stranger = await newRequester(w.h, w.league.inviteToken as string, 'Quinn');
    expect(await leftovers(w)).not.toHaveLength(0);

    await deleteLeague(w.h.ctx, w.owner.id, w.league.id, 'Friday Picks');

    expect(await leftovers(w)).toEqual([]);
    await expect(getLeague(w.h.ctx, w.sam.userId, w.league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(listRounds(w.h.ctx, w.sam.userId, w.league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(getInvite(w.h.ctx, w.league.inviteToken as string)).rejects.toMatchObject({
      code: 'not-found',
    });
    const me = await buildMe(w.h.ctx, { id: w.sam.userId, displayName: 'Sam' }, 'owner');
    expect(me.leagues).toEqual([]);
    expect(stranger.userId).toBeTruthy();
  });

  it('leaves other leagues alone', async () => {
    const w = await launchedLeague();
    const { createLeague } = await import('./leagues');
    const other = await createLeague(w.h.ctx, w.owner, { name: 'Other League' });
    await deleteLeague(w.h.ctx, w.owner.id, w.league.id, 'Friday Picks');
    await expect(getLeague(w.h.ctx, w.owner.id, other.id)).resolves.toMatchObject({
      name: 'Other League',
    });
    expect((await buildMe(w.h.ctx, w.owner, 'owner')).leagues.map((l) => l.name)).toEqual([
      'Other League',
    ]);
  });

  it('is for admins only, and needs the exact name', async () => {
    const w = await launchedLeague();
    await expect(
      deleteLeague(w.h.ctx, w.sam.userId, w.league.id, 'Friday Picks'),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const outsider = await newRequester(w.h, w.league.inviteToken as string, 'Quinn');
    await expect(
      deleteLeague(w.h.ctx, outsider.userId, w.league.id, 'Friday Picks'),
    ).rejects.toMatchObject({ code: 'not-found' });
    for (const name of [undefined, '', 'friday picks', 'Friday', 42]) {
      await expect(deleteLeague(w.h.ctx, w.owner.id, w.league.id, name)).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    expect(await getLeague(w.h.ctx, w.owner.id, w.league.id)).toBeTruthy();
  });
});

describe('leagues saved before a setting existed', () => {
  it('show the default for the missing setting', async () => {
    const w = await launchedLeague();
    const old: Partial<typeof DEFAULT_LEAGUE_SETTINGS> = { ...DEFAULT_LEAGUE_SETTINGS };
    delete old.themeStyle;
    const doc = await w.h.ctx.db.get<Record<string, unknown>>(paths.league(w.league.id));
    await w.h.ctx.db.set(paths.league(w.league.id), { ...doc, settings: old } as never);
    const view = await getLeague(w.h.ctx, w.owner.id, w.league.id);
    expect(view.settings.themeStyle).toBe('admin');
    expect(view.settings.pacing).toBeDefined();
  });
});
