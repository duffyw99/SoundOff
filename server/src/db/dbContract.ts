import { describe, expect, it } from 'vitest';
import type { Db } from './db';

let counter = 0;
/** A document path that no other test uses, so tests never interfere with each other. */
const uniquePath = () =>
  `contract/doc-${Date.now()}-${counter++}-${Math.random().toString(36).slice(2)}`;

/**
 * Behaviour every Db implementation must have. Run against the in-memory model in normal test
 * runs and against the real Firestore emulator in `npm run test:emulator`.
 */
export function dbContract(makeDb: () => Db): void {
  describe('get and set', () => {
    it('returns undefined for a document that does not exist', async () => {
      expect(await makeDb().get(uniquePath())).toBeUndefined();
    });

    it('round-trips a document', async () => {
      const db = makeDb();
      const path = uniquePath();
      const data = { name: 'x', n: 3, ok: true, tags: ['a', 'b'], nested: { deep: 1 } };
      await db.set(path, data);
      expect(await db.get(path)).toEqual(data);
    });

    it('replaces a document on set', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { a: 1, b: 2 });
      await db.set(path, { a: 5 });
      expect(await db.get(path)).toEqual({ a: 5 });
    });
  });

  describe('transactions', () => {
    it('applies a read-modify-write', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { count: 1 });
      await db.transact(async (tx) => {
        const current = await tx.get<{ count: number }>(path);
        tx.set(path, { count: (current?.count ?? 0) + 1 });
      });
      expect(await db.get(path)).toEqual({ count: 2 });
    });

    it('sees a missing document as undefined and can create it', async () => {
      const db = makeDb();
      const path = uniquePath();
      const seen = await db.transact(async (tx) => {
        const current = await tx.get(path);
        tx.set(path, { created: true });
        return current;
      });
      expect(seen).toBeUndefined();
      expect(await db.get(path)).toEqual({ created: true });
    });

    it('returns the value the function returns', async () => {
      expect(await makeDb().transact(async () => 'hello')).toBe('hello');
    });

    it('writes nothing if the function throws', async () => {
      const db = makeDb();
      const path = uniquePath();
      await expect(
        db.transact(async (tx) => {
          await tx.get(path);
          tx.set(path, { should: 'not exist' });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await db.get(path)).toBeUndefined();
    });

    it('counts every increment when several transactions run at once', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { count: 0 });
      const increment = () =>
        db.transact(async (tx) => {
          const current = await tx.get<{ count: number }>(path);
          tx.set(path, { count: (current?.count ?? 0) + 1 });
        });
      await Promise.all(Array.from({ length: 5 }, increment));
      expect(await db.get(path)).toEqual({ count: 5 });
    });
  });
}
