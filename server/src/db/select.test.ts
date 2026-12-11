import { describe, expect, it } from 'vitest';
import { selectDatabase } from './select';

describe('selectDatabase', () => {
  it('defaults to Firestore', () => {
    expect(selectDatabase({})).toBe('firestore');
    expect(selectDatabase({ DATABASE: '' })).toBe('firestore');
    expect(selectDatabase({ NODE_ENV: 'production' })).toBe('firestore');
  });

  it('allows the in-memory database outside production', () => {
    expect(selectDatabase({ DATABASE: 'memory', NODE_ENV: 'development' })).toBe('memory');
    expect(selectDatabase({ DATABASE: ' memory ' })).toBe('memory');
  });

  it('refuses the in-memory database in production', () => {
    expect(() => selectDatabase({ DATABASE: 'memory', NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });

  it('rejects anything else', () => {
    expect(() => selectDatabase({ DATABASE: 'mongodb' })).toThrow(/DATABASE must be/);
  });
});
