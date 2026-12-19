import type { Firestore } from '@google-cloud/firestore';
import { afterAll, describe } from 'vitest';
import { roundsContract } from '../domain/roundsContract';
import { submissionsContract } from '../domain/submissionsContract';
import { tickContract } from '../tick/tickContract';
import { dbContract } from './dbContract';
import { FirestoreDb, createFirestore } from './firestoreDb';

/**
 * Runs the same contract tests as the in-memory model, but against the real Firestore emulator.
 * Skipped unless FIRESTORE_EMULATOR_HOST is set, which `npm run test:emulator` does for you.
 */
const emulatorRunning = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.skipIf(!emulatorRunning)('FirestoreDb against the Firestore emulator', () => {
  const clients: Firestore[] = [];
  const open = (projectId: string): FirestoreDb => {
    const client = createFirestore(projectId);
    clients.push(client);
    return new FirestoreDb(client);
  };

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.terminate()));
  });

  // "demo-" projects never touch real Google services. Every test uses unique document paths.
  const shared = emulatorRunning ? open('demo-soundoff') : undefined;
  dbContract(() => shared as FirestoreDb);

  // The tick document is one fixed path, so each tick test gets its own project (the emulator keeps
  // projects apart), which starts empty.
  let projectCounter = 0;
  tickContract(() => open(`demo-tick-${Date.now()}-${projectCounter++}`));

  roundsContract(() => open(`demo-rounds-${Date.now()}-${projectCounter++}`));
  submissionsContract(() => open(`demo-submissions-${Date.now()}-${projectCounter++}`));
});
