import { describe, expect, it } from 'vitest';
import type { Db } from '../db/db';
import type { RoundDoc } from './docs';
import { createLeague } from './leagues';
import { paths } from './paths';
import { changeRound, launchLeague, listRounds } from './rounds';
import { bootstrapOwner } from './setup';
import { DAY, makeHarness } from './testkit';

/**
 * Rounds behaviour that depends on the database's transactions: many documents in one
 * transaction, and several requests racing. Run against the in-memory model and, in the emulator
 * job, against Firestore. `makeDb` must return a database no other test is using (a fresh project).
 */
export function roundsContract(makeDb: () => Db): void {
  async function setup(settings: Record<string, unknown>) {
    const h = makeHarness(new Date('2026-12-10T12:00:00.000Z'), makeDb());
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    const league = await createLeague(
      h.ctx,
      { id: owner.userId, displayName: 'Olivia' },
      {
        name: 'Friday Picks',
        settings,
      },
    );
    const startsAt = new Date(h.nowMs + DAY).toISOString();
    await launchLeague(h.ctx, owner.userId, league.id, startsAt);
    return { h, ownerId: owner.userId, leagueId: league.id, startsAt };
  }
  const doc = async (w: Awaited<ReturnType<typeof setup>>, index: number) =>
    (await w.h.ctx.db.get<RoundDoc>(paths.round(w.leagueId, index))) as RoundDoc;

  describe('rounds on a real database', () => {
    it('launches a league of 100 rounds in one transaction and reads them back', async () => {
      const w = await setup({ rounds: 100, submissionDays: 14, votingDays: 14 });
      const r = await listRounds(w.h.ctx, w.ownerId, w.leagueId);
      expect(r.rounds).toHaveLength(100);
      expect(r.rounds[99]?.index).toBe(100);
    });

    it('cannot be launched twice, even at the same moment', async () => {
      const w = await setup({ rounds: 3 });
      const results = await Promise.allSettled([
        launchLeague(w.h.ctx, w.ownerId, w.leagueId, w.startsAt),
        launchLeague(w.h.ctx, w.ownerId, w.leagueId, w.startsAt),
      ]);
      expect(results.every((r) => r.status === 'rejected')).toBe(true);
      expect((await doc(w, 1)).version).toBe(1);
    });

    it('changes a round once when two admins advance it at the same moment', async () => {
      const w = await setup({ rounds: 3, pacing: 'dynamic' });
      w.h.advance(DAY + 1000);
      await Promise.all([
        changeRound(w.h.ctx, w.ownerId, w.leagueId, '1', 'advance', { from: 'submission' }),
        changeRound(w.h.ctx, w.ownerId, w.leagueId, '1', 'advance', { from: 'submission' }),
      ]);
      expect((await doc(w, 1)).version).toBe(2);
      expect((await doc(w, 3)).version).toBe(2);
    });

    it('fills an automatic theme once when several people look at the same moment', async () => {
      const w = await setup({ rounds: 3 });
      w.h.advance(DAY + 1000);
      const views = await Promise.all(
        Array.from({ length: 4 }, () => listRounds(w.h.ctx, w.ownerId, w.leagueId)),
      );
      expect(new Set(views.map((v) => v.rounds[0]?.theme?.title)).size).toBe(1);
      expect((await doc(w, 1)).version).toBe(2);
    });
  });
}
