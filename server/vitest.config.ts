import { defineConfig } from 'vitest/config';

// The in-memory tests finish in milliseconds, so the default 5 s limit is plenty. Against the
// Firestore emulator, transactions that collide are retried with back-off, and the emulator is
// shared by every test file running at once, so a contended test can take several seconds on a
// slower machine. The limit is raised only when the emulator is in use, so a hang in the fast
// tests is still caught quickly.
export default defineConfig({
  test: {
    testTimeout: process.env.FIRESTORE_EMULATOR_HOST ? 30_000 : 5_000,
  },
});
