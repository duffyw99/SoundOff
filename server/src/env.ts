import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Finds a local .env file in the working directory or its parent (the repository root). */
export function findDevEnvFile(
  cwd: string,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  for (const dir of [cwd, resolve(cwd, '..')]) {
    const candidate = resolve(dir, '.env');
    if (exists(candidate)) return candidate;
  }
  return undefined;
}
