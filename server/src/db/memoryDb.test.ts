import { describe, expect, it } from 'vitest';
import { dbContract } from './dbContract';
import { MemoryDb } from './memoryDb';

describe('MemoryDb', () => {
  dbContract(() => new MemoryDb());

  describe('model specifics', () => {
    it('retries a transaction that conflicts with another one', async () => {
      const db = new MemoryDb();
      await db.set('t/doc', { count: 0 });
      let runs = 0;
      const slow = db.transact(async (tx) => {
        runs += 1;
        const current = await tx.get<{ count: number }>('t/doc');
        await new Promise((resolve) => setTimeout(resolve, 5)); // let the other one commit first
        tx.set('t/doc', { count: (current?.count ?? 0) + 1 });
      });
      const fast = db.transact(async (tx) => {
        const current = await tx.get<{ count: number }>('t/doc');
        tx.set('t/doc', { count: (current?.count ?? 0) + 1 });
      });
      await Promise.all([slow, fast]);
      expect(await db.get('t/doc')).toEqual({ count: 2 });
      expect(runs).toBe(2); // the slow one ran twice
    });

    it('gives up after too many conflicts', async () => {
      const db = new MemoryDb(2);
      await db.set('t/doc', { count: 0 });
      const always = () =>
        db.transact(async (tx) => {
          await tx.get('t/doc');
          await db.set('t/doc', { count: Math.random() }); // someone else always wins
          tx.set('t/doc', { count: -1 });
        });
      await expect(always()).rejects.toThrow('too much contention');
    });

    it('notices a conflict even when the other transaction deleted the document', async () => {
      const db = new MemoryDb();
      await db.set('t/doc', { count: 1 });
      let runs = 0;
      const slow = db.transact(async (tx) => {
        runs += 1;
        const current = await tx.get('t/doc');
        await new Promise((resolve) => setTimeout(resolve, 5));
        tx.set('t/doc', { seen: Boolean(current) });
      });
      await db.delete('t/doc'); // lands while the slow transaction is still running
      await slow;
      expect(runs).toBe(2);
      expect(await db.get('t/doc')).toEqual({ seen: false });
    });

    it('rejects a read after a write, as Firestore does', async () => {
      const db = new MemoryDb();
      await expect(
        db.transact(async (tx) => {
          tx.set('t/a', { x: 1 });
          await tx.get('t/b');
        }),
      ).rejects.toThrow('reads in a transaction must come before writes');
    });

    it('does not let callers change stored data through returned objects', async () => {
      const db = new MemoryDb();
      await db.set('t/doc', { list: [1] });
      const copy = await db.get<{ list: number[] }>('t/doc');
      copy?.list.push(2);
      expect(await db.get('t/doc')).toEqual({ list: [1] });
    });
  });
});
