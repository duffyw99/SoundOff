import { describe, expect, it } from 'vitest';
import type { Db } from '../db/db';
import type { EntryDoc } from './docs';
import { paths } from './paths';
import { submitBallot, saveBallot } from './ballots';
import type { RoundDoc } from './docs';
import { absentees, settleRound } from './settle';
import { getPlaylist, submitSong, swapSong } from './submissions';
import { clockTo } from './submissionsKit';
import { launchedLeague, link } from './submissionsKit';

/**
 * Submission behaviour that depends on real transactions: several people acting at once. Run
 * against the in-memory model and, in the emulator job, against Firestore.
 */
export function submissionsContract(makeDb: () => Db): void {
  describe('submissions on a real database', () => {
    it('lets only one of several players submit the same video at the same moment', async () => {
      const w = await launchedLeague({}, { db: makeDb() });
      const people = [w.owner.id, w.sam.userId, w.pat.userId];
      const results = await Promise.allSettled(
        people.map((id) =>
          submitSong(w.h.ctx, id, w.league.id, '1', { link: link('aaaaaaaaaa1') }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'conflict' });
      }
      const claim = await w.h.ctx.db.get<{ holders: unknown[] }>(
        paths.claim(w.league.id, 1, 't-aaaaaaaaaa1'),
      );
      expect(claim?.holders).toHaveLength(1);
    });

    it('never lets one player pass the song limit, even when sending many at once', async () => {
      const w = await launchedLeague({ songsPerPlayer: 2 }, { db: makeDb() });
      const ids = ['aaaaaaaaaa1', 'bbbbbbbbbb2', 'cccccccccc3', 'dddddddddd4'];
      const results = await Promise.allSettled(
        ids.map((id) => submitSong(w.h.ctx, w.sam.userId, w.league.id, '1', { link: link(id) })),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
      const entry = await w.h.ctx.db.get<EntryDoc>(paths.entry(w.league.id, 1, w.sam.userId));
      expect(entry?.submissions).toHaveLength(2);
      // Exactly the songs that were saved hold claims.
      for (const id of ids) {
        const saved = entry?.submissions.some((s) => s.trackId === id) ?? false;
        const claim = await w.h.ctx.db.get(paths.claim(w.league.id, 1, `t-${id}`));
        expect(claim !== undefined).toBe(saved);
      }
    });

    it('lets only one of two players swap to the same video at the same moment', async () => {
      const w = await launchedLeague({}, { db: makeDb() });
      const a = await submitSong(w.h.ctx, w.sam.userId, w.league.id, '1', {
        link: link('aaaaaaaaaa1'),
      });
      const b = await submitSong(w.h.ctx, w.pat.userId, w.league.id, '1', {
        link: link('bbbbbbbbbb2'),
      });
      const results = await Promise.allSettled([
        swapSong(w.h.ctx, w.sam.userId, w.league.id, '1', a.submission.id, {
          link: link('cccccccccc3'),
        }),
        swapSong(w.h.ctx, w.pat.userId, w.league.id, '1', b.submission.id, {
          link: link('cccccccccc3'),
        }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const claim = await w.h.ctx.db.get<{ holders: unknown[] }>(
        paths.claim(w.league.id, 1, 't-cccccccccc3'),
      );
      expect(claim?.holders).toHaveLength(1);
      // The loser still holds the song they had.
      const held = await Promise.all(
        ['aaaaaaaaaa1', 'bbbbbbbbbb2'].map((id) =>
          w.h.ctx.db.get(paths.claim(w.league.id, 1, `t-${id}`)),
        ),
      );
      expect(held.filter((c) => c !== undefined)).toHaveLength(1);
    });
  });

  describe('playlists and ballots on a real database', () => {
    async function votingWorld(settings: Record<string, unknown> = {}) {
      const w = await launchedLeague(settings, { db: makeDb() });
      const picks = [
        [w.owner.id, 'aaaaaaaaaa1'],
        [w.sam.userId, 'bbbbbbbbbb2'],
        [w.pat.userId, 'cccccccccc3'],
      ] as const;
      for (const [id, video] of picks) {
        await submitSong(w.h.ctx, id, w.league.id, '1', { link: link(video) });
      }
      clockTo(w, 4);
      return w;
    }

    it('stores one playlist order when everyone asks for it at the same moment', async () => {
      const w = await votingWorld();
      const people = [w.owner.id, w.sam.userId, w.pat.userId];
      const results = await Promise.all(
        [...people, ...people].map((id) => getPlaylist(w.h.ctx, id, w.league.id, '1')),
      );
      const orders = results.map((r) => r.tracks.map((t) => t.id));
      for (const o of orders) expect(o).toEqual(orders[0]);
      const stored = await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, 1));
      expect(stored?.playlistOrder).toEqual(orders[0]);
    });

    it('locks a ballot even when it is submitted twice at the same moment', async () => {
      const w = await votingWorld();
      const tracks = (await getPlaylist(w.h.ctx, w.sam.userId, w.league.id, '1')).tracks;
      const [a, b] = tracks.filter((t) => !t.mine).map((t) => t.id) as [string, string];
      const votes = (first: number) => ({ votes: { [a]: { up: first }, [b]: { up: 10 - first } } });
      const results = await Promise.allSettled([
        submitBallot(w.h.ctx, w.sam.userId, w.league.id, '1', votes(5)),
        submitBallot(w.h.ctx, w.sam.userId, w.league.id, '1', votes(4)),
        saveBallot(w.h.ctx, w.sam.userId, w.league.id, '1', votes(3)),
      ]);
      const submitted = results.slice(0, 2).filter((r) => r.status === 'fulfilled');
      expect(submitted).toHaveLength(1);
      const ballot = await w.h.ctx.db.get<{
        status: string;
        votes: Record<string, { up: number }>;
      }>(paths.ballot(w.league.id, 1, w.sam.userId));
      expect(ballot?.status).toBe('final');
      // What is stored is exactly what the one successful submission sent.
      const winner = submitted[0] as PromiseFulfilledResult<{ ballot: { votes: unknown } }>;
      expect(ballot?.votes).toEqual(winner.value.ballot.votes);
    });

    it('moves the later rounds earlier once when the last ballots arrive together (Dynamic)', async () => {
      const w = await votingWorld({ pacing: 'dynamic' });
      const people = [w.owner.id, w.sam.userId, w.pat.userId];
      // Everyone but the last has already voted; the last two submit at the same moment.
      const cast = async (id: string) => {
        const tracks = (await getPlaylist(w.h.ctx, id, w.league.id, '1')).tracks;
        const [x, y] = tracks.filter((t) => !t.mine).map((t) => t.id) as [string, string];
        return submitBallot(w.h.ctx, id, w.league.id, '1', {
          votes: { [x]: { up: 5 }, [y]: { up: 5 } },
        });
      };
      await cast(people[0] as string);
      const roundOf = (n: number) => w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, n));
      const before = { first: await roundOf(1), second: await roundOf(2) };
      await Promise.all([cast(people[1] as string), cast(people[2] as string)]);
      const after = { first: await roundOf(1), second: await roundOf(2) };
      // Voting ended now, and the next round moved earlier by exactly the time saved, not twice.
      expect(after.first?.votingClosesAt).toBe(w.h.ctx.now().toISOString());
      const saved = Date.parse(before.first?.votingClosesAt as string) - w.h.ctx.now().getTime();
      expect(saved).toBeGreaterThan(0);
      expect(
        Date.parse(before.second?.submissionOpensAt as string) -
          Date.parse(after.second?.submissionOpensAt as string),
      ).toBe(saved);
      expect(await absentees(w.h.ctx, w.league.id, 1)).toEqual([]);
    });

    it('finalizes each draft once when several people settle the round at the same moment', async () => {
      const w = await votingWorld();
      const tracks = (await getPlaylist(w.h.ctx, w.sam.userId, w.league.id, '1')).tracks;
      const [x] = tracks.filter((t) => !t.mine).map((t) => t.id) as [string];
      await saveBallot(w.h.ctx, w.sam.userId, w.league.id, '1', { votes: { [x]: { up: 2 } } });
      clockTo(w, 8);
      const counts = await Promise.all([1, 2, 3].map(() => settleRound(w.h.ctx, w.league.id, 1)));
      expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
    });
  });
}
