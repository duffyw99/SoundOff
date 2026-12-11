import { describe, expect, it } from 'vitest';
import { DISPLAY_NAME_MAX, normalizeDisplayName, normalizeLeagueName } from './index';

describe('normalizeDisplayName', () => {
  it.each([
    ['Alex', 'Alex'],
    ['  Alex  ', 'Alex'],
    ['Alex   Smith', 'Alex Smith'],
    ['Alex\tSmith\n', 'Alex Smith'],
    ['José', 'José'],
    ['Zoë 🎸', 'Zoë 🎸'],
    ['李小龍', '李小龍'],
    ["O'Brien-Smith Jr.", "O'Brien-Smith Jr."],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeDisplayName(input)).toEqual({ ok: true, value: expected });
  });

  it('composes accents so the same name always looks the same', () => {
    const decomposed = 'Jose\u0301'; // "e" plus a combining accent
    expect(normalizeDisplayName(decomposed)).toEqual({ ok: true, value: 'José' });
  });

  it('keeps emoji built with a zero-width joiner', () => {
    const family = '👨\u200d👩\u200d👧';
    expect(normalizeDisplayName(family)).toEqual({ ok: true, value: family });
  });

  it.each([[''], ['   '], ['\n\t']])('rejects %j as empty', (input) => {
    expect(normalizeDisplayName(input)).toEqual({ ok: false, reason: 'empty' });
  });

  it.each([
    ['zero-width space', 'Al\u200bex'],
    ['right-to-left override', 'Alex\u202e'],
    ['null character', 'Al\u0000ex'],
    ['less-than sign', 'Alex<script>'],
    ['greater-than sign', 'Alex>'],
    ['bell character', 'Al\u0007ex'],
    ['start-of-heading control character', 'Al\u0001ex'],
  ])('rejects %s', (_name, input) => {
    expect(normalizeDisplayName(input)).toEqual({ ok: false, reason: 'invalid-characters' });
  });

  it('counts characters, not UTF-16 units, against the limit', () => {
    expect(normalizeDisplayName('🎸'.repeat(DISPLAY_NAME_MAX)).ok).toBe(true);
    expect(normalizeDisplayName('🎸'.repeat(DISPLAY_NAME_MAX + 1))).toEqual({
      ok: false,
      reason: 'too-long',
    });
    expect(normalizeDisplayName('a'.repeat(DISPLAY_NAME_MAX)).ok).toBe(true);
    expect(normalizeDisplayName('a'.repeat(DISPLAY_NAME_MAX + 1))).toEqual({
      ok: false,
      reason: 'too-long',
    });
  });

  it('measures length after collapsing whitespace', () => {
    const padded = `${'a'.repeat(DISPLAY_NAME_MAX)}${' '.repeat(50)}`;
    expect(normalizeDisplayName(padded).ok).toBe(true);
  });
});

describe('normalizeLeagueName', () => {
  it('allows longer names than display names', () => {
    expect(normalizeLeagueName('x'.repeat(60)).ok).toBe(true);
    expect(normalizeLeagueName('x'.repeat(61))).toEqual({ ok: false, reason: 'too-long' });
  });
});
