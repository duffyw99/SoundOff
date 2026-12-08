import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { cloudLoggerOptions } from './logging';

const port = Number(process.env.PORT ?? 8080);

// In the container the web build sits next to the server bundle, in ./public.
// In local development that folder does not exist and Vite serves the web app instead.
const here = dirname(fileURLToPath(import.meta.url));
const staticDir = process.env.STATIC_DIR ?? resolve(here, 'public');

const app = buildApp({
  logger: cloudLoggerOptions(process.env.LOG_LEVEL ?? 'info'),
  ...(existsSync(staticDir) ? { staticDir } : {}),
});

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
