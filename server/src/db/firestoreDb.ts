import { Firestore } from '@google-cloud/firestore';
import type { Db, DocData, DocTx } from './db';

/**
 * Creates the Firestore client. On Cloud Run the project and credentials come from the
 * environment automatically. Locally, set FIRESTORE_EMULATOR_HOST to talk to the emulator
 * (the client library reads it by itself), and pass a project ID such as "demo-soundoff".
 */
export function createFirestore(projectId?: string): Firestore {
  return new Firestore({
    ...(projectId ? { projectId } : {}),
    ignoreUndefinedProperties: true,
  });
}

export class FirestoreDb implements Db {
  private readonly firestore: Firestore;
  private readonly maxAttempts: number;

  constructor(firestore: Firestore, maxAttempts = 10) {
    this.firestore = firestore;
    this.maxAttempts = maxAttempts;
  }

  async get<T extends DocData>(path: string): Promise<T | undefined> {
    const snapshot = await this.firestore.doc(path).get();
    return snapshot.exists ? (snapshot.data() as T) : undefined;
  }

  async set(path: string, data: DocData): Promise<void> {
    await this.firestore.doc(path).set(data);
  }

  async transact<T>(fn: (tx: DocTx) => Promise<T>): Promise<T> {
    return this.firestore.runTransaction(
      async (transaction) =>
        fn({
          get: async <U extends DocData>(path: string): Promise<U | undefined> => {
            const snapshot = await transaction.get(this.firestore.doc(path));
            return snapshot.exists ? (snapshot.data() as U) : undefined;
          },
          set: (path, data) => {
            transaction.set(this.firestore.doc(path), data);
          },
        }),
      { maxAttempts: this.maxAttempts },
    );
  }
}
