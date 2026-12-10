// Bundles the server (and the shared package) into one file for the container image.
import { build } from 'esbuild';

// These stay out of the bundle and are installed as real packages in the container image.
// The Firestore client (google-gax) finds its protocol definition files on disk relative to its
// own location, which cannot work once it is merged into a single file.
const external = ['@google-cloud/firestore', 'google-auth-library'];

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/server.mjs',
  sourcemap: true,
  external,
  // Some bundled CommonJS dependencies call require().
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
