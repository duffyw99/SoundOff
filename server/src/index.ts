import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApiConfig } from './api/config';
import { randomToken } from './auth/tokens';
import { buildApp } from './app';
import type { Db } from './db/db';
import { FirestoreDb, createFirestore } from './db/firestoreDb';
import { MemoryDb } from './db/memoryDb';
import { selectDatabase } from './db/select';
import { findDevEnvFile } from './env';
import { cloudLoggerOptions } from './logging';
import { selectMusicProvider } from './music/select';
import { createGoogleVerifier, createTickAuthorizer, loadTickAuthSettings } from './tick/auth';

// Local development: read settings from a git-ignored .env file. Never done in production, where
// Cloud Run supplies the environment. Variables that are already set are not overwritten.
if (process.env.NODE_ENV !== 'production') {
  const envFile = findDevEnvFile(process.cwd());
  if (envFile) process.loadEnvFile(envFile);
}

const port = Number(process.env.PORT ?? 8080);

// In the container the web build sits next to the server bundle, in ./public.
// In local development that folder does not exist and Vite serves the web app instead.
const here = dirname(fileURLToPath(import.meta.url));
const staticDir = process.env.STATIC_DIR ?? resolve(here, 'public');

// Throws (so the server does not start) if the tick auth bypass is enabled outside development.
const tickSettings = loadTickAuthSettings(process.env);
const tickVerifier = tickSettings.audience
  ? createGoogleVerifier(tickSettings.audience)
  : undefined;

const databaseKind = selectDatabase(process.env);
const db: Db =
  databaseKind === 'memory'
    ? new MemoryDb()
    : new FirestoreDb(createFirestore(process.env.GOOGLE_CLOUD_PROJECT));

// Throws (so the server does not start) if a required secret is missing in production.
const apiConfig = loadApiConfig(process.env);

// Throws if the fake provider is requested in production. A missing YouTube key does not stop the
// server: song lookups are refused with a clear message instead.
const music = selectMusicProvider(process.env);

const app = buildApp({
  logger: cloudLoggerOptions(process.env.LOG_LEVEL ?? 'info'),
  ...(existsSync(staticDir) ? { staticDir } : {}),
  trustProxy: apiConfig.trustProxy,
  api: {
    ctx: {
      db,
      now: () => new Date(),
      token: randomToken,
      pepper: apiConfig.pepper,
      music: music.provider,
    },
    leagueCreation: apiConfig.leagueCreation,
    ownerSetupToken: apiConfig.ownerSetupToken,
    secureCookies: apiConfig.secureCookies,
  },
  tick: { db, authorize: createTickAuthorizer(tickSettings, tickVerifier) },
});

if (databaseKind === 'memory') {
  app.log.warn('Using the in-memory database: all data is lost when the server stops.');
}
for (const warning of [...apiConfig.warnings, ...music.warnings]) app.log.warn(warning);
if (!apiConfig.ownerSetupToken) {
  app.log.info('OWNER_SETUP_TOKEN is not set: the one-time owner setup endpoint is disabled.');
}

if (tickSettings.bypass) {
  app.log.warn('Tick authentication is DISABLED (development only).');
} else if (!tickSettings.audience || !tickSettings.callerEmail) {
  app.log.warn(
    'INTERNAL_TICK_AUDIENCE or INTERNAL_TICK_CALLER is not set: /internal/tick will answer 503.',
  );
}

// Cloud Run sends SIGTERM before stopping an instance.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

try {
  await app.listen({ port, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
