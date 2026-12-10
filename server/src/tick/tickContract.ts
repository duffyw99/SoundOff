import { describe, expect, it } from 'vitest';
import type { Db } from '../db/db';
import { TICK_DOC_PATH, TICK_INTERVAL_MS, processTick, type TickState } from './processTick';

const MINUTE = 60 * 1000;
// A fixed instant, rounded down to a slot boundary so the arithmetic below is easy to follow.
const SLOT_START =
  Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / TICK_INTERVAL_MS) * TICK_INTERVAL_MS;
const at = (offsetMs: number) => new Date(SLOT_START + offsetMs);

/**
 * Tick behaviour that must hold for every Db implementation. The factory must return a database
 * with no tick state in it (a fresh one each time).
 */
export function tickContract(makeFreshDb: () => Db): void {
  describe('processTick', () => {
    it('handles the first tick', async () => {
      const db = makeFreshDb();
      const result = await processTick(db, at(0));
      expect(result).toMatchObject({ changed: true, count: 1 });
      const stored = await db.get<TickState>(TICK_DOC_PATH);
      expect(stored).toMatchObject({ count: 1, slot: result.slot });
    });

    it('ignores a repeat delivery in the same slot', async () => {
      const db = makeFreshDb();
      await processTick(db, at(0));
      const again = await processTick(db, at(MINUTE));
      expect(again).toMatchObject({ changed: false, count: 1 });
    });

    it('handles the next slot', async () => {
      const db = makeFreshDb();
      await processTick(db, at(0));
      const next = await processTick(db, at(TICK_INTERVAL_MS));
      expect(next).toMatchObject({ changed: true, count: 2 });
    });

    it('ignores a late tick from an older slot', async () => {
      const db = makeFreshDb();
      await processTick(db, at(TICK_INTERVAL_MS));
      const late = await processTick(db, at(0));
      expect(late).toMatchObject({ changed: false, count: 1 });
    });

    it('makes exactly one change when several ticks for the same slot arrive at once', async () => {
      const db = makeFreshDb();
      const results = await Promise.all(
        Array.from({ length: 8 }, () => processTick(db, at(30_000))),
      );
      expect(results.filter((r) => r.changed)).toHaveLength(1);
      expect(results.every((r) => r.count === 1)).toBe(true);
      expect((await db.get<TickState>(TICK_DOC_PATH))?.count).toBe(1);
    });

    it('stays consistent when ticks for several slots overlap', async () => {
      const db = makeFreshDb();
      const times = [0, 10_000, TICK_INTERVAL_MS, TICK_INTERVAL_MS + 5_000, 2 * TICK_INTERVAL_MS];
      const results = await Promise.all(times.map((t) => processTick(db, at(t))));
      const changed = results.filter((r) => r.changed);

      // How many ticks change anything depends on commit order: if the newest slot commits first,
      // the older ones arrive stale and are ignored. So only the invariants are asserted.
      const slots = changed.map((r) => r.slot);
      expect(new Set(slots).size).toBe(slots.length); // at most one change per slot
      expect(changed.length).toBeGreaterThanOrEqual(1);
      expect(changed.length).toBeLessThanOrEqual(3);

      const stored = await db.get<TickState>(TICK_DOC_PATH);
      expect(stored?.slot).toBe(Math.floor(at(2 * TICK_INTERVAL_MS).getTime() / TICK_INTERVAL_MS)); // the newest slot always wins
      expect(stored?.count).toBe(changed.length); // the counter matches the reported changes
    });
  });
}
