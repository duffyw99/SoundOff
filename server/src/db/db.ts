/**
 * A deliberately small document-database interface. The app talks to this, not to Firestore
 * directly, so the same logic and the same tests run against Firestore (production and the
 * emulator) and against an in-memory model (fast unit tests, no emulator needed).
 *
 * Paths are Firestore-style document paths with an even number of segments, e.g. "system/tick".
 */
export type DocData = Record<string, unknown>;

export interface DocTx {
  /** Reads a document inside the transaction. Resolves to undefined if it does not exist. */
  get<T extends DocData>(path: string): Promise<T | undefined>;
  /** Buffers a write that is applied atomically when the transaction commits. */
  set(path: string, data: DocData): void;
}

export interface Db {
  get<T extends DocData>(path: string): Promise<T | undefined>;
  set(path: string, data: DocData): Promise<void>;
  /**
   * Runs `fn` as an atomic read-modify-write. If another transaction changes a document this one
   * read, `fn` is run again, so it must have no side effects other than `tx.set`. Do all reads
   * before any writes.
   */
  transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T>;
}
