import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findDevEnvFile } from './env';

describe('findDevEnvFile', () => {
  const cwd = resolve('/repo/server');

  it('prefers a .env in the working directory', () => {
    const found = findDevEnvFile(cwd, () => true);
    expect(found).toBe(resolve(cwd, '.env'));
  });

  it('falls back to the parent directory', () => {
    const parent = resolve(cwd, '..', '.env');
    expect(findDevEnvFile(cwd, (p) => p === parent)).toBe(parent);
  });

  it('returns undefined when there is none', () => {
    expect(findDevEnvFile(cwd, () => false)).toBeUndefined();
  });
});
