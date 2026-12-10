import type { Db, DocData, DocTx } from './db';

interface Stored {
  data: DocData;
  version: number;
}

/**
 * In-memory model of Firestore's transaction behaviour, for fast tests. Transactions are
 * optimistic: each records the version of every document it reads, and at commit time it is
 * retried if any of them changed in the meantime. Reads yield to the event loop so that
 * concurrent transactions genuinely interleave, as they do against a real database.
 */
export class MemoryDb implements Db {
  private readonly docs = new Map<string, Stored>();
  private readonly maxAttempts: number;

  constructor(maxAttempts = 10) {
    this.maxAttempts = maxAttempts;
  }

  async get<T extends DocData>(path: string): Promise<T | undefined> {
    await Promise.resolve();
    const stored = this.docs.get(path);
    return stored ? (structuredClone(stored.data) as T) : undefined;
  }

  async set(path: string, data: DocData): Promise<void> {
    await Promise.resolve();
    this.write(path, data);
  }

  async transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const readVersions = new Map<string, number>();
      const writes = new Map<string, DocData>();

      const tx: DocTx = {
        get: async <U extends DocData>(path: string): Promise<U | undefined> => {
          if (writes.size > 0)
            throw new Error('All reads in a transaction must come before writes');
          await Promise.resolve();
          const stored = this.docs.get(path);
          readVersions.set(path, stored?.version ?? 0);
          return stored ? (structuredClone(stored.data) as U) : undefined;
        },
        set: (path, data) => {
          writes.set(path, structuredClone(data));
        },
      };

      const result = await fn(tx);

      // Commit: check and apply with no await in between, so it is atomic.
      const conflict = [...readVersions].some(
        ([path, version]) => (this.docs.get(path)?.version ?? 0) !== version,
      );
      if (conflict) continue;
      for (const [path, data] of writes) this.write(path, data);
      return result;
    }
    throw new Error('Transaction failed: too much contention');
  }

  private write(path: string, data: DocData): void {
    this.docs.set(path, {
      data: structuredClone(data),
      version: (this.docs.get(path)?.version ?? 0) + 1,
    });
  }
}
