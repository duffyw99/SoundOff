import type { Db } from '../db/db';

/** Where the tick bookkeeping lives. */
export const TICK_DOC_PATH = 'system/tick';

/** The scheduler fires every 5 minutes. A "slot" is one 5-minute window since the epoch. */
export const TICK_INTERVAL_MS = 5 * 60 * 1000;

export interface TickState extends Record<string, unknown> {
  slot: number;
  count: number;
  lastTickAt: string;
}

export interface TickResult {
  /** False when this tick was a duplicate (or older than one already handled) and did nothing. */
  changed: boolean;
  count: number;
  slot: number;
}

/**
 * Handles one scheduler tick, exactly once per slot, however many times it is delivered and
 * however many instances receive it at the same moment.
 *
 * The scheduler can deliver a tick more than once, and Cloud Run can run two instances, so two
 * requests for the same slot may arrive together. The read-check-write below runs in a single
 * transaction, so only one of them sees "slot not handled yet" and makes the change.
 *
 * This is a stand-in for the real work. Later, "advance due phases" replaces the counter, and each
 * round transition is guarded the same way (a version field compared inside a transaction).
 */
export async function processTick(db: Db, now: Date): Promise<TickResult> {
  const slot = Math.floor(now.getTime() / TICK_INTERVAL_MS);
  return db.transact(async (tx) => {
    const state = await tx.get<TickState>(TICK_DOC_PATH);
    if (state && state.slot >= slot) {
      return { changed: false, count: state.count, slot: state.slot };
    }
    const count = (state?.count ?? 0) + 1;
    tx.set(TICK_DOC_PATH, { slot, count, lastTickAt: now.toISOString() });
    return { changed: true, count, slot };
  });
}
