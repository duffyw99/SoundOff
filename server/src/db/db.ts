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
  /** Buffers a delete that is applied atomically when the transaction commits. */
  delete(path: string): void;
}

/** A document found by `list`: its ID (the last segment of its path) and its data. */
export interface ListedDoc<T extends DocData = DocData> {
  id: string;
  data: T;
}

export interface Db {
  get<T extends DocData>(path: string): Promise<T | undefined>;
  set(path: string, data: DocData): Promise<void>;
  /** Deletes a document. Deleting one that does not exist is not an error. */
  delete(path: string): Promise<void>;
  /**
   * Lists the documents directly inside a collection, such as "leagues/abc/members". Documents in
   * deeper sub-collections are not included. The order is not specified, so sort the result.
   * Lists cannot be used inside a transaction: keep collections small and read them outside one.
   */
  list<T extends DocData>(collectionPath: string): Promise<ListedDoc<T>[]>;
  /**
   * Runs `fn` as an atomic read-modify-write. If another transaction changes a document this one
   * read, `fn` is run again, so it must have no side effects other than `tx.set`. Do all reads
   * before any writes.
   */
  transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T>;
}
