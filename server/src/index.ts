import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { FirestoreDb, createFirestore } from './db/firestoreDb';
import { findDevEnvFile } from './env';
import { cloudLoggerOptions } from './logging';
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

const db = new FirestoreDb(createFirestore(process.env.GOOGLE_CLOUD_PROJECT));

const app = buildApp({
  logger: cloudLoggerOptions(process.env.LOG_LEVEL ?? 'info'),
  ...(existsSync(staticDir) ? { staticDir } : {}),
  tick: { db, authorize: createTickAuthorizer(tickSettings, tickVerifier) },
});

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
