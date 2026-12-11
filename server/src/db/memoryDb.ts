import type { Db, DocData, DocTx, ListedDoc } from './db';

/**
 * In-memory model of Firestore's transaction behaviour, for fast tests. Transactions are
 * optimistic: each records the version of every document it reads, and at commit time it is
 * retried if any of them changed in the meantime. Reads yield to the event loop so that
 * concurrent transactions genuinely interleave, as they do against a real database.
 */
export class MemoryDb implements Db {
  private readonly docs = new Map<string, DocData>();
  /** Bumped on every write and delete, and kept after a delete, so conflicts are still noticed. */
  private readonly versions = new Map<string, number>();
  private readonly maxAttempts: number;

  constructor(maxAttempts = 10) {
    this.maxAttempts = maxAttempts;
  }

  async get<T extends DocData>(path: string): Promise<T | undefined> {
    await Promise.resolve();
    const stored = this.docs.get(path);
    return stored ? (structuredClone(stored) as T) : undefined;
  }

  async set(path: string, data: DocData): Promise<void> {
    await Promise.resolve();
    this.write(path, data);
  }

  async delete(path: string): Promise<void> {
    await Promise.resolve();
    this.remove(path);
  }

  async list<T extends DocData>(collectionPath: string): Promise<ListedDoc<T>[]> {
    await Promise.resolve();
    const prefix = `${collectionPath}/`;
    const found: ListedDoc<T>[] = [];
    for (const [path, data] of this.docs) {
      if (!path.startsWith(prefix)) continue;
      const id = path.slice(prefix.length);
      if (id.includes('/')) continue; // belongs to a sub-collection
      found.push({ id, data: structuredClone(data) as T });
    }
    return found;
  }

  async transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const readVersions = new Map<string, number>();
      const writes = new Map<string, DocData | null>(); // null means delete

      const tx: DocTx = {
        get: async <U extends DocData>(path: string): Promise<U | undefined> => {
          if (writes.size > 0)
            throw new Error('All reads in a transaction must come before writes');
          await Promise.resolve();
          const stored = this.docs.get(path);
          readVersions.set(path, this.versions.get(path) ?? 0);
          return stored ? (structuredClone(stored) as U) : undefined;
        },
        set: (path, data) => {
          writes.set(path, structuredClone(data));
        },
        delete: (path) => {
          writes.set(path, null);
        },
      };

      const result = await fn(tx);

      // Commit: check and apply with no await in between, so it is atomic.
      const conflict = [...readVersions].some(
        ([path, version]) => (this.versions.get(path) ?? 0) !== version,
      );
      if (conflict) continue;
      for (const [path, data] of writes) {
        if (data === null) this.remove(path);
        else this.write(path, data);
      }
      return result;
    }
    throw new Error('Transaction failed: too much contention');
  }

  private write(path: string, data: DocData): void {
    this.docs.set(path, structuredClone(data));
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
  }

  private remove(path: string): void {
    this.docs.delete(path);
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
  }
}
