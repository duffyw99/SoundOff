import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS, type LeagueSettings } from '@soundoff/shared';
import { createLeague, getLeague, updateLeague } from './leagues';
import { changeRound, launchLeague, listRounds, setRoundTheme } from './rounds';
import type { RoundDoc } from './docs';
import { paths } from './paths';
import { DAY, approvedMember, makeHarness, newRequester, seedLeague } from './testkit';
import { bootstrapOwner } from './setup';

/** Start of round 1: one day after the harness clock starts (2026-12-10T12:00Z). */
const STARTS_AT = '2026-12-11T12:00:00.000Z';
const START_MS = Date.parse(STARTS_AT);

async function launched(settings: Partial<LeagueSettings> = {}) {
  const h = makeHarness();
  const owner = await bootstrapOwner(h.ctx, 'Olivia');
  const ownerUser = { id: owner.userId, displayName: 'Olivia' };
  const league = await createLeague(h.ctx, ownerUser, { name: 'Friday Picks', settings });
  const inviteToken = league.inviteToken as string;
  const sam = await approvedMember(h, league, inviteToken, ownerUser.id, 'Sam');
  const pat = await approvedMember(h, league, inviteToken, ownerUser.id, 'Pat');
  await launchLeague(h.ctx, ownerUser.id, league.id, STARTS_AT);
  return { h, owner: ownerUser, league, inviteToken, sam, pat };
}
type World = Awaited<ReturnType<typeof launched>>;

/** Moves the clock to `offsetDays` after round 1 opens. */
const clockTo = (w: World, offsetDays: number) =>
  w.h.advance(START_MS + offsetDays * DAY - w.h.nowMs);

const roundDoc = async (w: World, index: number) =>
  (await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, index))) as RoundDoc;

describe('the league view', () => {
  it('says whether the league has been launched', async () => {
    const h = makeHarness();
    const base = await seedLeague(h);
    expect((await getLeague(h.ctx, base.owner.id, base.league.id)).launched).toBe(false);
    await launchLeague(h.ctx, base.owner.id, base.league.id, STARTS_AT);
    expect((await getLeague(h.ctx, base.owner.id, base.league.id)).launched).toBe(true);
  });
});

describe('launching', () => {
  it('creates every round back to back from the start time', async () => {
    const w = await launched({ rounds: 4, submissionDays: 3, votingDays: 4 });
    const r = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(r.launched).toBe(true);
    expect(r.startsAt).toBe(STARTS_AT);
    expect(r.rounds).toHaveLength(4);
    expect(r.rounds[0]).toMatchObject({
      index: 1,
      phase: 'scheduled',
      submissionOpensAt: STARTS_AT,
      submissionClosesAt: '2026-12-14T12:00:00.000Z',
      votingClosesAt: '2026-12-18T12:00:00.000Z',
      version: 1,
    });
    expect(r.rounds[1]?.submissionOpensAt).toBe(r.rounds[0]?.votingClosesAt);
  });

  it('is for admins, and only once', async () => {
    const w = await launched();
    await expect(launchLeague(w.h.ctx, w.owner.id, w.league.id, STARTS_AT)).rejects.toMatchObject({
      code: 'conflict',
    });

    const h = makeHarness();
    const base = await seedLeague(h);
    const sam = await approvedMember(h, base.league, base.inviteToken, base.owner.id, 'Sam');
    await expect(launchLeague(h.ctx, sam.userId, base.league.id, STARTS_AT)).rejects.toMatchObject({
      code: 'forbidden',
    });
    const stranger = await newRequester(h, base.inviteToken, 'Zed');
    await expect(
      launchLeague(h.ctx, stranger.userId, base.league.id, STARTS_AT),
    ).rejects.toMatchObject({ code: 'not-found' });
    expect((await listRounds(h.ctx, base.owner.id, base.league.id)).launched).toBe(false);
  });

  it('refuses a missing, garbled, past or far-off start', async () => {
    const h = makeHarness();
    const base = await seedLeague(h);
    for (const bad of [undefined, 5, 'soon', '2026-12-01T00:00:00Z', '2028-01-01T00:00:00Z']) {
      await expect(
        launchLeague(h.ctx, base.owner.id, base.league.id, bad),
        String(bad),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
    expect((await listRounds(h.ctx, base.owner.id, base.league.id)).launched).toBe(false);
  });

  it('works for the largest league', async () => {
    const w = await launched({ rounds: 100, submissionDays: 14, votingDays: 14 });
    const r = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(r.rounds).toHaveLength(100);
  });

  it('locks the schedule settings but not the others', async () => {
    const w = await launched();
    for (const change of [
      { rounds: 12 },
      { submissionDays: 5 },
      { votingDays: 2 },
      { pacing: 'dynamic' },
      { themeStyle: 'kingOfTheHill' },
    ]) {
      await expect(
        updateLeague(w.h.ctx, w.owner.id, w.league.id, { settings: change }),
        JSON.stringify(change),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    const ok = await updateLeague(w.h.ctx, w.owner.id, w.league.id, {
      name: 'Renamed',
      settings: { upvotePool: 20, perSongCap: 7, rounds: DEFAULT_LEAGUE_SETTINGS.rounds },
    });
    expect(ok.settings).toMatchObject({ upvotePool: 20, perSongCap: 7 });
  });

  it('lets settings change freely before launch', async () => {
    const h = makeHarness();
    const base = await seedLeague(h);
    const updated = await updateLeague(h.ctx, base.owner.id, base.league.id, {
      settings: { rounds: 12, pacing: 'dynamic', themeStyle: 'kingOfTheHill' },
    });
    expect(updated.settings).toMatchObject({ rounds: 12, pacing: 'dynamic' });
    expect((await getLeague(h.ctx, base.owner.id, base.league.id)).settings.rounds).toBe(12);
  });
});

describe('before launch', () => {
  it('has no rounds, and nothing to change', async () => {
    const h = makeHarness();
    const base = await seedLeague(h);
    expect(await listRounds(h.ctx, base.owner.id, base.league.id)).toEqual({
      launched: false,
      rounds: [],
    });
    await expect(
      setRoundTheme(h.ctx, base.owner.id, base.league.id, '1', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      changeRound(h.ctx, base.owner.id, base.league.id, '1', 'advance', { from: 'submission' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('who sees what', () => {
  it('lists rounds for members only', async () => {
    const w = await launched();
    const stranger = await newRequester(w.h, w.inviteToken, 'Zed');
    await expect(listRounds(w.h.ctx, stranger.userId, w.league.id)).rejects.toMatchObject({
      code: 'not-found',
    });
    expect((await listRounds(w.h.ctx, w.sam.userId, w.league.id)).rounds.length).toBeGreaterThan(0);
  });

  it('hides themes of rounds that have not opened from members, not from admins', async () => {
    const w = await launched();
    await setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '3', {
      title: 'Rainy drive',
      description: 'Wipers on',
    });
    const admin = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    const member = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    expect(admin.rounds[2]?.theme).toEqual({ title: 'Rainy drive', description: 'Wipers on' });
    expect(admin.rounds[2]?.themeSetBy).toBe('admin');
    expect(member.rounds[2]?.theme).toBeNull();
    expect(member.rounds[2]).not.toHaveProperty('themeSetBy');
    expect(JSON.stringify(member)).not.toContain('Rainy drive');
  });

  it('shows a theme once its round has opened', async () => {
    const w = await launched();
    await setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '1', { title: 'Opening night' });
    clockTo(w, 1);
    const member = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    expect(member.rounds[0]).toMatchObject({
      phase: 'submission',
      theme: { title: 'Opening night', description: '' },
      themeSetBy: 'admin',
      canEditTheme: false,
    });
  });

  it('says who may edit which theme', async () => {
    const w = await launched();
    const admin = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    const member = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    expect(admin.rounds.every((r) => r.canEditTheme)).toBe(true);
    expect(member.rounds.some((r) => r.canEditTheme)).toBe(false);
    clockTo(w, 1);
    const later = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(later.rounds[0]?.canEditTheme).toBe(false); // opened
    expect(later.rounds[1]?.canEditTheme).toBe(true);
  });

  it('never includes anything about who submitted or who won', async () => {
    const w = await launched();
    const doc = await roundDoc(w, 1);
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...doc, winnerUserId: w.sam.userId });
    clockTo(w, 30);
    const json = JSON.stringify(await listRounds(w.h.ctx, w.pat.userId, w.league.id));
    expect(json).not.toContain(w.sam.userId);
    expect(json).not.toContain('winner');
  });
});

describe('automatic themes', () => {
  it('fills a preset into a round that opens without a theme, once', async () => {
    const w = await launched();
    clockTo(w, 1);
    const first = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    const round = first.rounds[0];
    expect(round?.theme?.title).toBeTruthy();
    expect(round?.themeSetBy).toBe('automatic');
    expect(round?.version).toBe(2);

    const second = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(second.rounds[0]).toMatchObject({ theme: round?.theme, version: 2 });
    expect(first.rounds[1]?.theme).toBeNull(); // round 2 has not opened
  });

  it('never overwrites a theme an admin set, and does not repeat presets', async () => {
    const w = await launched({ rounds: 5, submissionDays: 1, votingDays: 1 });
    await setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '2', { title: 'Mine' });
    clockTo(w, 20); // all rounds have opened
    const r = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(r.rounds[1]?.theme?.title).toBe('Mine');
    expect(r.rounds[1]?.themeSetBy).toBe('admin');
    const titles = r.rounds.map((x) => x.theme?.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('happens even when two people look at the same moment', async () => {
    const w = await launched();
    clockTo(w, 1);
    const [a, b] = await Promise.all([
      listRounds(w.h.ctx, w.sam.userId, w.league.id),
      listRounds(w.h.ctx, w.pat.userId, w.league.id),
    ]);
    expect(a.rounds[0]?.theme).toEqual(b.rounds[0]?.theme);
    expect((await roundDoc(w, 1)).version).toBe(2);
  });
});

describe('setting a theme', () => {
  it('lets an admin set a round that has not opened, and cleans the text', async () => {
    const w = await launched();
    const r = await setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '2', {
      title: '  Slow   Sunday ',
      description: '   ',
    });
    expect(r.rounds[1]?.theme).toEqual({ title: 'Slow Sunday', description: '' });
    expect(r.rounds[1]?.version).toBe(2);
  });

  it('refuses bad themes, bad round numbers and unknown rounds', async () => {
    const w = await launched({ rounds: 3 });
    for (const input of [
      { title: '' },
      { title: '<b>x</b>' },
      { title: 'x'.repeat(61) },
      { title: 4 },
    ]) {
      await expect(
        setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '2', input),
      ).rejects.toMatchObject({ code: 'invalid' });
    }
    for (const index of ['0', '-1', 'abc', '1.5', '', '1000', '4', undefined]) {
      await expect(
        setRoundTheme(w.h.ctx, w.owner.id, w.league.id, index, { title: 'X' }),
        String(index),
      ).rejects.toMatchObject({ code: 'not-found' });
    }
  });

  it('refuses members, and refuses everyone once the round has opened', async () => {
    const w = await launched();
    await expect(
      setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '2', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    clockTo(w, 1);
    await expect(
      setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '1', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('is for members only', async () => {
    const w = await launched();
    const stranger = await newRequester(w.h, w.inviteToken, 'Zed');
    await expect(
      setRoundTheme(w.h.ctx, stranger.userId, w.league.id, '2', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('King of the Hill', () => {
  /** Round 1 revealed with Sam as its winner; round 2 is running. */
  async function sameWinnerWorld() {
    const w = await launched({
      themeStyle: 'kingOfTheHill',
      rounds: 5,
      submissionDays: 3,
      votingDays: 4,
    });
    const doc = await roundDoc(w, 1);
    // Milestone 4 will record the winner at reveal. Until then the tests record it directly.
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...doc, winnerUserId: w.sam.userId });
    return w;
  }

  it('lets the winner of round 1 set round 3 during round 2', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 8); // round 1 revealed, round 2 open
    const view = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    expect(view.rounds.map((r) => r.canEditTheme)).toEqual([false, false, true, false, false]);

    const r = await setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', {
      title: 'King’s pick',
    });
    expect(r.rounds[2]).toMatchObject({
      theme: { title: 'King’s pick' },
      themeSetBy: 'winner',
    });
  });

  it('tells the winner, and only the winner, that they won the choice of round 3', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 8);
    const flagged = async (who: string) =>
      (await listRounds(w.h.ctx, who, w.league.id)).rounds.map(
        (r) => r.winnerMayEditTheme === true,
      );
    expect(await flagged(w.sam.userId)).toEqual([false, false, true, false, false]);
    expect(await flagged(w.pat.userId)).toEqual([false, false, false, false, false]);
    // An admin who can edit anything is not told they won unless they did.
    expect(await flagged(w.owner.id)).toEqual([false, false, false, false, false]);
    clockTo(w, 15); // round 3 has opened: the window is closed
    expect(await flagged(w.sam.userId)).toEqual([false, false, false, false, false]);
  });

  it('tells an admin who won that they won', async () => {
    const w = await sameWinnerWorld();
    const doc = await roundDoc(w, 1);
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...doc, winnerUserId: w.owner.id });
    clockTo(w, 8);
    const view = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    expect(view.rounds[2]).toMatchObject({ canEditTheme: true, winnerMayEditTheme: true });
    expect(view.rounds[3]?.winnerMayEditTheme).toBeUndefined();
  });

  it('never says it in a league where admins choose the themes', async () => {
    const w = await launched({ rounds: 5 });
    const doc = await roundDoc(w, 1);
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...doc, winnerUserId: w.sam.userId });
    clockTo(w, 8);
    const view = await listRounds(w.h.ctx, w.sam.userId, w.league.id);
    expect(view.rounds.some((r) => r.winnerMayEditTheme)).toBe(false);
  });

  it('lets only that winner do it, and only for round 3', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 8);
    for (const [who, index] of [
      [w.pat.userId, '3'], // someone else
      [w.sam.userId, '4'], // not their round
      [w.sam.userId, '5'],
    ] as const) {
      await expect(
        setRoundTheme(w.h.ctx, who, w.league.id, index, { title: 'X' }),
        `${who} ${index}`,
      ).rejects.toMatchObject({ code: 'forbidden' });
    }
    await expect(
      setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '2', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'conflict' }); // already open
  });

  it('does not let the winner act before the reveal', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 5); // round 1 is still in voting
    await expect(
      setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('closes when round 3 opens, and an admin can override before then', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 8);
    await setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', { title: 'King’s pick' });
    const overridden = await setRoundTheme(w.h.ctx, w.owner.id, w.league.id, '3', {
      title: 'Admin’s pick',
    });
    expect(overridden.rounds[2]).toMatchObject({
      theme: { title: 'Admin’s pick' },
      themeSetBy: 'admin',
    });

    clockTo(w, 15); // round 3 has opened
    await expect(
      setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', { title: 'Too late' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('gives a winner nothing in an admin-style league', async () => {
    const w = await launched({ rounds: 5 });
    const doc = await roundDoc(w, 1);
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...doc, winnerUserId: w.sam.userId });
    clockTo(w, 8);
    await expect(
      setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', { title: 'X' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('falls back to a preset when the winner never sets a theme', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 15);
    const r = await listRounds(w.h.ctx, w.pat.userId, w.league.id);
    expect(r.rounds[2]?.themeSetBy).toBe('automatic');
  });

  it('shows the winner the theme they set before the round opens, and nobody else', async () => {
    const w = await sameWinnerWorld();
    clockTo(w, 8);
    await setRoundTheme(w.h.ctx, w.sam.userId, w.league.id, '3', { title: 'King’s pick' });
    expect((await listRounds(w.h.ctx, w.sam.userId, w.league.id)).rounds[2]?.theme?.title).toBe(
      'King’s pick',
    );
    expect((await listRounds(w.h.ctx, w.pat.userId, w.league.id)).rounds[2]?.theme).toBeNull();
  });
});

describe('advancing and extending', () => {
  it('ends the submission phase now (steady: later rounds stay put)', async () => {
    const w = await launched({ rounds: 3 });
    clockTo(w, 1);
    const before = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    const r = await changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'advance', {
      from: 'submission',
    });
    expect(r.rounds[0]?.phase).toBe('voting');
    expect(r.rounds[0]?.submissionClosesAt).toBe(new Date(w.h.nowMs).toISOString());
    expect(r.rounds[1]?.submissionOpensAt).toBe(before.rounds[1]?.submissionOpensAt);
  });

  it('moves everything earlier in a dynamic league', async () => {
    const w = await launched({ rounds: 3, pacing: 'dynamic' });
    clockTo(w, 1);
    const before = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    const r = await changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'advance', {
      from: 'submission',
    });
    const saved = Date.parse(before.rounds[0]?.submissionClosesAt ?? '') - w.h.nowMs;
    expect(saved).toBe(2 * DAY);
    expect(Date.parse(r.rounds[1]?.submissionOpensAt ?? '')).toBe(
      Date.parse(before.rounds[1]?.submissionOpensAt ?? '') - saved,
    );
    expect(r.rounds[0]?.votingClosesAt).toBe(r.rounds[1]?.submissionOpensAt);
  });

  it('does nothing the second time, even for two requests at once', async () => {
    const w = await launched({ rounds: 3, pacing: 'dynamic' });
    clockTo(w, 1);
    const results = await Promise.all([
      changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'advance', { from: 'submission' }),
      changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'advance', { from: 'submission' }),
    ]);
    expect(results[0].rounds).toEqual(results[1].rounds);
    expect((await roundDoc(w, 1)).version).toBe(2);
    expect((await roundDoc(w, 2)).version).toBe(2);
    await changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'advance', { from: 'submission' });
    expect((await roundDoc(w, 1)).version).toBe(2);
  });

  it('extends a deadline and moves what follows, once however often it is sent', async () => {
    const w = await launched({ rounds: 3 });
    clockTo(w, 1);
    const before = await listRounds(w.h.ctx, w.owner.id, w.league.id);
    const to = new Date(Date.parse(before.rounds[0]?.submissionClosesAt ?? '') + DAY).toISOString();
    const body = { phase: 'submission', to };
    const [a, b] = await Promise.all([
      changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'extend', body),
      changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'extend', body),
    ]);
    expect(a.rounds).toEqual(b.rounds);
    expect(a.rounds[0]?.submissionClosesAt).toBe(to);
    expect(Date.parse(a.rounds[1]?.submissionOpensAt ?? '')).toBe(
      Date.parse(before.rounds[1]?.submissionOpensAt ?? '') + DAY,
    );
    expect((await roundDoc(w, 3)).version).toBe(2);
  });

  it('refuses members, outsiders, bad input and the wrong phase', async () => {
    const w = await launched({ rounds: 3 });
    clockTo(w, 1);
    const stranger = await newRequester(w.h, w.inviteToken, 'Zed');
    const advance = (who: string, index: string, body: Record<string, unknown>) =>
      changeRound(w.h.ctx, who, w.league.id, index, 'advance', body);
    await expect(advance(w.sam.userId, '1', { from: 'submission' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(advance(stranger.userId, '1', { from: 'submission' })).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(advance(w.owner.id, '1', { from: 'nonsense' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(advance(w.owner.id, '1', { from: 'voting' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(advance(w.owner.id, '2', { from: 'submission' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(advance(w.owner.id, '9', { from: 'submission' })).rejects.toMatchObject({
      code: 'not-found',
    });

    const extend = (body: Record<string, unknown>) =>
      changeRound(w.h.ctx, w.owner.id, w.league.id, '1', 'extend', body);
    await expect(extend({ phase: 'submission' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(extend({ phase: 'submission', to: 'tomorrow' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(extend({ phase: 'submission', to: '2026-12-12T00:00:00Z' })).rejects.toMatchObject(
      { code: 'invalid' },
    );
    await expect(extend({ phase: 'submission', to: '2027-03-01T00:00:00Z' })).rejects.toMatchObject(
      { code: 'invalid' },
    );
  });
});
