import { describe, expect, it } from 'vitest';
import { saveBallot, submitBallot } from './ballots';
import type { ResultsDoc, RoundDoc } from './docs';
import { leaveLeague } from './members';
import { paths } from './paths';
import {
  computeResults,
  getResults,
  getStandings,
  recomputeResults,
  settleRevealedRounds,
} from './results';
import { getPlaylist, submitSong } from './submissions';
import { clockTo, launchedLeague, link } from './submissionsKit';
import { approvedMember } from './testkit';

/**
 * Owner (O), Sam (S) and Pat (P) each submit one song, a second apart so O was first. Kim is a
 * member who submits nothing. Pool 10, cap 5, so every voter has two songs to score and may give
 * 5 to each.
 */
async function world(settings: Record<string, unknown> = {}) {
  const w = await launchedLeague(settings);
  const kim = await approvedMember(
    w.h,
    w.league,
    w.league.inviteToken as string,
    w.owner.id,
    'Kim',
  );
  const picks: [string, string][] = [
    [w.owner.id, 'aaaaaaaaaa1'],
    [w.sam.userId, 'bbbbbbbbbb2'],
    [w.pat.userId, 'cccccccccc3'],
  ];
  for (const [id, video] of picks) {
    await submitSong(w.h.ctx, id, w.league.id, '1', { link: link(video) });
    w.h.advance(1000);
  }
  clockTo(w, 4); // voting
  const songOf: Record<string, string> = {};
  for (const [id] of picks) {
    const tracks = (await getPlaylist(w.h.ctx, id, w.league.id, '1')).tracks;
    songOf[id] = tracks.find((t) => t.mine)?.id as string;
  }
  return { w, kim: kim.userId, O: w.owner.id, S: w.sam.userId, P: w.pat.userId, songOf };
}
type World = Awaited<ReturnType<typeof world>>;

const votes = (x: World, who: string, gives: Record<string, number>, comment?: string) => {
  const body: Record<string, unknown> = {};
  for (const [user, up] of Object.entries(gives)) {
    body[x.songOf[user] as string] = { up, ...(comment ? { comment } : {}) };
  }
  return { votes: body };
};
const cast = (x: World, who: string, gives: Record<string, number>, comment?: string) =>
  submitBallot(x.w.h.ctx, who, x.w.league.id, '1', votes(x, who, gives, comment));
const draft = (x: World, who: string, gives: Record<string, number>) =>
  saveBallot(x.w.h.ctx, who, x.w.league.id, '1', votes(x, who, gives));
const reveal = (x: World) => clockTo(x.w, 8);
const results = (x: World, who: string) => getResults(x.w.h.ctx, who, x.w.league.id, '1');
const roundDoc = (x: World) =>
  x.w.h.ctx.db.get<RoundDoc>(paths.round(x.w.league.id, 1)) as Promise<RoundDoc>;

/** Everyone votes: O gives S 5 and P 5; S gives O 5 and P 5; P (a draft) gives O 2 and S 1. */
async function fullRound(x: World) {
  await cast(x, x.O, { [x.S]: 5, [x.P]: 5 });
  await cast(x, x.S, { [x.O]: 5, [x.P]: 5 });
  await draft(x, x.P, { [x.O]: 2, [x.S]: 1 });
  reveal(x);
}

describe('results of a round', () => {
  it('are not out before the reveal, and nothing is stored', async () => {
    const x = await world();
    for (const days of [0.5, 2, 4, 6]) {
      clockTo(x.w, days);
      await expect(results(x, x.S)).rejects.toMatchObject({ code: 'conflict' });
    }
    await settleRevealedRounds(x.w.h.ctx, x.S, x.w.league.id);
    expect((await roundDoc(x)).resultsComputedAt).toBeUndefined();
    expect(await x.w.h.ctx.db.get(paths.result(x.w.league.id, 1))).toBeUndefined();
  });

  it('score each song and rank the players, with a draft finalized at the deadline', async () => {
    const x = await world();
    await fullRound(x);
    const r = await results(x, x.S);
    // O: S5 + P2 = 7. S: O5 + P1 = 6. P: O5 + S5 = 10. Every song could score at most 5 + 5.
    expect(r.songs.map((s) => [s.songId, s.score, s.maxScore])).toEqual(
      expect.arrayContaining([
        [x.songOf[x.O], 7, 10],
        [x.songOf[x.S], 6, 10],
        [x.songOf[x.P], 10, 10],
      ]),
    );
    expect(r.players.map((p) => [p.displayName, p.score, p.rank])).toEqual([
      ['Pat', 10, 1],
      ['Olivia', 7, 2],
      ['Sam', 6, 3],
    ]);
    expect(r.winnerUserId).toBe(x.P);
    expect(r.leaders).toEqual([x.P]);
  });

  it('show each voter’s points and comment on each song', async () => {
    const x = await world();
    await cast(x, x.O, { [x.S]: 5, [x.P]: 5 }, 'from olivia');
    await cast(x, x.S, { [x.O]: 5, [x.P]: 5 });
    await cast(x, x.P, { [x.O]: 5, [x.S]: 5 });
    reveal(x);
    const r = await results(x, x.P);
    const song = r.songs.find((s) => s.songId === x.songOf[x.S]);
    expect(song?.awards).toHaveLength(2);
    expect(song?.awards).toEqual(
      expect.arrayContaining([
        { voterId: x.O, up: 5, down: 0, comment: 'from olivia' },
        { voterId: x.P, up: 5, down: 0, comment: null },
      ]),
    );
  });

  it('record the winner on the round, for King of the Hill, and say when they were worked out', async () => {
    const x = await world();
    await fullRound(x);
    expect((await roundDoc(x)).winnerUserId).toBeUndefined();
    await results(x, x.S);
    const round = await roundDoc(x);
    expect(round.winnerUserId).toBe(x.P);
    expect(round.resultsComputedAt).toBeDefined();
  });

  it('are not worked out on behalf of someone who is not a member', async () => {
    const x = await world();
    await fullRound(x);
    await settleRevealedRounds(x.w.h.ctx, 'u_nobody0000000000000000', x.w.league.id);
    expect((await roundDoc(x)).resultsComputedAt).toBeUndefined();
  });

  it('are recorded by anything that lists the rounds, with no one asking for the results', async () => {
    const x = await world();
    await fullRound(x);
    await settleRevealedRounds(x.w.h.ctx, x.S, x.w.league.id);
    expect((await roundDoc(x)).winnerUserId).toBe(x.P);
  });

  it('keep an absentee’s score but never let them win, and list them last', async () => {
    const x = await world();
    // P casts no ballot, yet has the best song. O's partial draft is finalized at the deadline.
    await draft(x, x.O, { [x.P]: 5 });
    await cast(x, x.S, { [x.O]: 5, [x.P]: 5 });
    reveal(x);
    const r = await results(x, x.S);
    expect(r.players.map((p) => [p.displayName, p.score, p.rank, p.absent])).toEqual([
      ['Olivia', 5, 1, false],
      ['Sam', 0, 2, false],
      ['Pat', 10, null, true],
    ]);
    expect(r.winnerUserId).toBe(x.O);
    expect((await roundDoc(x)).winnerUserId).toBe(x.O);
  });

  it('use the earliest submission to settle a tie, so the first to submit wins', async () => {
    const x = await world();
    // O and S each get 5 from one person.
    await cast(x, x.O, { [x.S]: 5, [x.P]: 5 });
    await cast(x, x.S, { [x.O]: 5, [x.P]: 5 });
    await cast(x, x.P, { [x.O]: 5, [x.S]: 5 });
    reveal(x);
    const r = await results(x, x.S);
    expect(r.players.map((p) => [p.displayName, p.score, p.rank])).toEqual([
      ['Olivia', 10, 1],
      ['Sam', 10, 2],
      ['Pat', 10, 3],
    ]);
    expect(r.winnerUserId).toBe(x.O);
  });

  it('name no winner when nobody scored', async () => {
    const x = await world();
    reveal(x);
    const r = await results(x, x.S);
    expect(r.winnerUserId).toBeNull();
    expect(r.players.every((p) => p.absent)).toBe(true);
    expect((await roundDoc(x)).winnerUserId).toBeUndefined();
    expect((await roundDoc(x)).resultsComputedAt).toBeDefined();
  });

  it('are worked out once, and the same on every read', async () => {
    const x = await world();
    await fullRound(x);
    const first = await results(x, x.S);
    x.w.h.advance(60_000);
    expect(await results(x, x.O)).toEqual(first);
    expect(await results(x, x.kim)).toEqual(first);
  });

  it('are open to every member, including one who did not play, and to nobody else', async () => {
    const x = await world();
    await fullRound(x);
    expect((await results(x, x.kim)).songs).toHaveLength(3);
    await expect(results(x, 'u_nobody0000000000000000')).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(getResults(x.w.h.ctx, x.O, x.w.league.id, '99')).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('keep the names of people who leave, and still count their points for others', async () => {
    const x = await world();
    await fullRound(x);
    await results(x, x.O);
    await leaveLeague(x.w.h.ctx, x.S, x.w.league.id);
    const r = await results(x, x.O);
    expect(r.players.find((p) => p.userId === x.S)?.displayName).toBe('Sam');
    expect(r.songs.find((s) => s.songId === x.songOf[x.O])?.score).toBe(7);
  });

  it('say "Former member" for someone who left before they were ever worked out', async () => {
    const x = await world();
    await fullRound(x);
    await leaveLeague(x.w.h.ctx, x.S, x.w.league.id);
    const r = await results(x, x.O);
    expect(r.players.find((p) => p.userId === x.S)?.displayName).toBe('Former member');
  });
});

describe('recomputing results (FR-9.7)', () => {
  it('rebuilds from the raw ballots, and updates the winner', async () => {
    const x = await world();
    await fullRound(x);
    const before = await results(x, x.S);
    expect(before.winnerUserId).toBe(x.P);
    // Corrupt the stored results, as a bug fix would repair.
    const stored = (await x.w.h.ctx.db.get<ResultsDoc>(
      paths.result(x.w.league.id, 1),
    )) as ResultsDoc;
    await x.w.h.ctx.db.set(paths.result(x.w.league.id, 1), {
      ...stored,
      results: { ...stored.results, winnerUserId: x.S, leaders: [x.S] },
    });
    expect((await results(x, x.S)).winnerUserId).toBe(x.S); // read as stored
    x.w.h.advance(60_000);
    expect(await recomputeResults(x.w.h.ctx, x.O, x.w.league.id, '1')).toEqual({ rebuilt: 1 });
    const after = await results(x, x.S);
    expect(after.winnerUserId).toBe(x.P);
    expect(after.songs).toEqual(before.songs);
    expect(after.computedAt).not.toBe(before.computedAt);
    expect((await roundDoc(x)).winnerUserId).toBe(x.P);
  });

  it('clears a winner that the raw votes no longer support', async () => {
    const x = await world();
    await fullRound(x);
    await results(x, x.S);
    expect((await roundDoc(x)).winnerUserId).toBe(x.P);
    for (const id of [x.O, x.S, x.P]) {
      await x.w.h.ctx.db.delete(paths.ballot(x.w.league.id, 1, id));
    }
    await recomputeResults(x.w.h.ctx, x.O, x.w.league.id, '1');
    expect((await results(x, x.S)).winnerUserId).toBeNull();
    expect((await roundDoc(x)).winnerUserId).toBeUndefined();
  });

  it('keeps the name of someone who has left when it rebuilds', async () => {
    const x = await world();
    await fullRound(x);
    await results(x, x.O);
    await leaveLeague(x.w.h.ctx, x.S, x.w.league.id);
    await recomputeResults(x.w.h.ctx, x.O, x.w.league.id, '1');
    const r = await results(x, x.O);
    expect(r.players.find((p) => p.userId === x.S)?.displayName).toBe('Sam');
  });

  it('rebuilds every revealed round, and skips ones not revealed', async () => {
    const x = await world();
    await fullRound(x);
    expect(await recomputeResults(x.w.h.ctx, x.O, x.w.league.id, null)).toEqual({ rebuilt: 1 });
    clockTo(x.w, 1000);
    const all = await recomputeResults(x.w.h.ctx, x.O, x.w.league.id, null);
    expect(all.rebuilt).toBeGreaterThan(1);
  });

  it('is for admins only, and only for a round that is revealed', async () => {
    const x = await world();
    await fullRound(x);
    await expect(recomputeResults(x.w.h.ctx, x.S, x.w.league.id, '1')).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      recomputeResults(x.w.h.ctx, 'u_nobody0000000000000000', x.w.league.id, null),
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(recomputeResults(x.w.h.ctx, x.O, x.w.league.id, '2')).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('does not run on a round that is not revealed', async () => {
    const x = await world();
    await expect(computeResults(x.w.h.ctx, x.w.league.id, 1, true)).rejects.toMatchObject({
      code: 'conflict',
    });
  });
});

describe('league standings', () => {
  const standings = (x: World, who = x.S) => getStandings(x.w.h.ctx, who, x.w.league.id);

  it('are empty before any round is revealed, with no champion', async () => {
    const x = await world();
    const s = await standings(x);
    expect(s).toMatchObject({ revealedRounds: 0, complete: false, entries: [], champions: [] });
    expect(s.roundCount).toBeGreaterThan(1);
  });

  it('build from the stored rounds, and do not declare a champion until the last is revealed', async () => {
    const x = await world();
    await fullRound(x);
    const s = await standings(x);
    expect(s.revealedRounds).toBe(1);
    expect(s.complete).toBe(false);
    expect(s.champions).toEqual([]);
    expect(s.entries.map((e) => [e.displayName, e.rank, e.score, e.fraction])).toEqual([
      ['Pat', 1, 10, 1],
      ['Olivia', 2, 7, 0.7],
      ['Sam', 3, 6, 0.6],
    ]);
    expect(s.rounds).toEqual([{ index: 1, winnerUserId: x.P, winnerName: 'Pat' }]);
  });

  it('declare the champion once every round has been revealed', async () => {
    const x = await world();
    await fullRound(x);
    clockTo(x.w, 1000);
    const s = await standings(x);
    expect(s.complete).toBe(true);
    expect(s.revealedRounds).toBe(s.roundCount);
    expect(s.champions).toEqual([x.P]);
    expect(s.entries[0]).toMatchObject({ displayName: 'Pat', rank: 1 });
  });

  it('leave an absentee’s round out of their points and show how many they missed', async () => {
    const x = await world();
    await draft(x, x.O, { [x.P]: 5 });
    await cast(x, x.S, { [x.O]: 5, [x.P]: 5 });
    reveal(x);
    const s = await standings(x);
    const pat = s.entries.find((e) => e.displayName === 'Pat');
    expect(pat).toMatchObject({ score: 0, rounds: 0, absences: 1 });
    expect(s.entries[0]).toMatchObject({ displayName: 'Olivia', rank: 1, score: 5 });
  });

  it('do not list someone who has left, but their points still count for the others', async () => {
    const x = await world();
    await fullRound(x);
    await leaveLeague(x.w.h.ctx, x.S, x.w.league.id);
    const s = await standings(x, x.O);
    expect(s.entries.map((e) => e.displayName)).toEqual(['Pat', 'Olivia']);
    expect(s.entries.find((e) => e.displayName === 'Olivia')?.score).toBe(7);
  });

  it('are for members only', async () => {
    const x = await world();
    await expect(standings(x, 'u_nobody0000000000000000')).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('are the same however many times they are asked for', async () => {
    const x = await world();
    await fullRound(x);
    const a = await standings(x);
    expect(await standings(x, x.kim)).toEqual(a);
  });
});
