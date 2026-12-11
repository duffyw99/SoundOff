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

  describe('delete', () => {
    it('removes a document', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { a: 1 });
      await db.delete(path);
      expect(await db.get(path)).toBeUndefined();
    });

    it('is not an error to delete a document that does not exist', async () => {
      await expect(makeDb().delete(uniquePath())).resolves.toBeUndefined();
    });
  });

  describe('list', () => {
    const uniqueCollection = () =>
      `contractList${Date.now()}x${counter++}x${Math.random().toString(36).slice(2)}`;

    it('returns an empty list for an empty collection', async () => {
      expect(await makeDb().list(uniqueCollection())).toEqual([]);
    });

    it('returns the documents in a collection with their IDs', async () => {
      const db = makeDb();
      const collection = uniqueCollection();
      await db.set(`${collection}/a`, { n: 1 });
      await db.set(`${collection}/b`, { n: 2 });
      const listed = await db.list<{ n: number }>(collection);
      expect(listed.sort((x, y) => x.id.localeCompare(y.id))).toEqual([
        { id: 'a', data: { n: 1 } },
        { id: 'b', data: { n: 2 } },
      ]);
    });

    it('does not include documents from sub-collections or other collections', async () => {
      const db = makeDb();
      const collection = uniqueCollection();
      await db.set(`${collection}/a`, { n: 1 });
      await db.set(`${collection}/a/children/x`, { n: 2 });
      await db.set(`${uniqueCollection()}/z`, { n: 3 });
      expect((await db.list(collection)).map((d) => d.id)).toEqual(['a']);
    });

    it('does not list a deleted document', async () => {
      const db = makeDb();
      const collection = uniqueCollection();
      await db.set(`${collection}/a`, { n: 1 });
      await db.set(`${collection}/b`, { n: 2 });
      await db.delete(`${collection}/a`);
      expect((await db.list(collection)).map((d) => d.id)).toEqual(['b']);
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

    it('applies a delete together with a write', async () => {
      const db = makeDb();
      const from = uniquePath();
      const to = uniquePath();
      await db.set(from, { token: 'abc' });
      await db.transact(async (tx) => {
        const current = await tx.get<{ token: string }>(from);
        tx.delete(from);
        tx.set(to, { token: current?.token });
      });
      expect(await db.get(from)).toBeUndefined();
      expect(await db.get(to)).toEqual({ token: 'abc' });
    });

    it('does not delete if the function throws', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { keep: true });
      await expect(
        db.transact(async (tx) => {
          await tx.get(path);
          tx.delete(path);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await db.get(path)).toEqual({ keep: true });
    });

    it('lets only one of several transactions claim and delete the same document', async () => {
      const db = makeDb();
      const path = uniquePath();
      await db.set(path, { claimable: true });
      const claim = () =>
        db.transact(async (tx) => {
          const current = await tx.get(path);
          if (!current) return false;
          tx.delete(path);
          return true;
        });
      const results = await Promise.all(Array.from({ length: 4 }, claim));
      expect(results.filter(Boolean)).toHaveLength(1);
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
