import { describe, expect, it } from 'vitest';
import type { Db } from '../db/db';
import type { EntryDoc } from './docs';
import { paths } from './paths';
import { submitSong, swapSong } from './submissions';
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
}
