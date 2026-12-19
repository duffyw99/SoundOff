import { describe, expect, it } from 'vitest';
import type { Db, DocData, DocTx, ListedDoc } from '../db/db';
import { MemoryDb } from '../db/memoryDb';
import { TICK_DOC_PATH, TICK_INTERVAL_MS, processTick, type TickState } from './processTick';
import { tickContract } from './tickContract';

describe('processTick (in-memory)', () => {
  tickContract(() => new MemoryDb());

  it('derives the slot from the time', async () => {
    const t = new Date(Date.UTC(2026, 11, 8, 12, 7, 31));
    const result = await processTick(new MemoryDb(), t);
    expect(result.slot).toBe(Math.floor(t.getTime() / TICK_INTERVAL_MS));
  });
});

/** Wraps a Db and delays every read by a random amount, to force different commit orders. */
class JitterDb implements Db {
  private readonly inner: Db;
  private readonly random: () => number;

  constructor(inner: Db, random: () => number) {
    this.inner = inner;
    this.random = random;
  }

  // A random number of event-loop turns, not setTimeout: Windows rounds a 1-3 ms timer up to
  // about 15 ms, which made this test far slower there than on Linux.
  private async delay(): Promise<void> {
    const turns = Math.floor(this.random() * 4);
    for (let i = 0; i < turns; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  }

  async get<T extends DocData>(path: string): Promise<T | undefined> {
    await this.delay();
    return this.inner.get<T>(path);
  }

  async set(path: string, data: DocData): Promise<void> {
    await this.delay();
    return this.inner.set(path, data);
  }

  async delete(path: string): Promise<void> {
    await this.delay();
    return this.inner.delete(path);
  }

  async list<T extends DocData>(collectionPath: string): Promise<ListedDoc<T>[]> {
    await this.delay();
    return this.inner.list<T>(collectionPath);
  }

  transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T> {
    return this.inner.transact((tx) =>
      fn({
        get: async <U extends DocData>(path: string) => {
          await this.delay();
          return tx.get<U>(path);
        },
        set: (path, data) => tx.set(path, data),
        delete: (path) => tx.delete(path),
      }),
    );
  }
}

describe('processTick under random interleavings', () => {
  it('keeps its invariants however concurrent ticks for different slots commit', async () => {
    let seed = 20261208;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const base = Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / TICK_INTERVAL_MS);
    const newestSlot = base + 2;
    const times = [0, 10_000, TICK_INTERVAL_MS, TICK_INTERVAL_MS + 5_000, 2 * TICK_INTERVAL_MS].map(
      (offset) => new Date(base * TICK_INTERVAL_MS + offset),
    );

    for (let run = 0; run < 150; run++) {
      const db = new JitterDb(new MemoryDb(), random);
      const results = await Promise.all(times.map((t) => processTick(db, t)));
      const changed = results.filter((r) => r.changed);
      const slots = changed.map((r) => r.slot);

      expect(new Set(slots).size, `run ${run}`).toBe(slots.length);
      expect(changed.length, `run ${run}`).toBeGreaterThanOrEqual(1);
      expect(changed.length, `run ${run}`).toBeLessThanOrEqual(3);
      const stored = await db.get<TickState>(TICK_DOC_PATH);
      expect(stored?.slot, `run ${run}`).toBe(newestSlot);
      expect(stored?.count, `run ${run}`).toBe(changed.length);
    }
  });
});
