import { describe, expect, it } from 'vitest';
import {
  ARTIST_MAX_LENGTH,
  COMMENT_MAX_LENGTH,
  SUBMISSION_ID_FORMAT,
  cleanArtist,
  cleanComment,
  normalizeArtist,
  normalizeForMatch,
} from './submissions';

describe('normalizeForMatch', () => {
  it.each([
    ["Don't Stop (Official Video)", 'dont stop'],
    ['DON’T STOP [Remastered 2011]', 'dont stop'],
    ['Song - Official Audio', 'song'],
    ['Song | Lyrics', 'song'],
    ['Café del Mar', 'cafe del mar'],
    ['Rock & Roll', 'rock and roll'],
    ['  Many   spaces!! ', 'many spaces'],
    ['夜に駆ける', '夜に駆ける'],
    ['(Only Brackets)', ''],
    ['', ''],
  ])('%j → %j', (input, expected) => {
    expect(normalizeForMatch(input)).toBe(expected);
  });

  it('matches with or without an apostrophe', () => {
    expect(normalizeForMatch("Don't Stop")).toBe(normalizeForMatch('Dont Stop'));
  });

  it('keeps a hyphenated title that is not a label', () => {
    expect(normalizeForMatch('Half-Light - Part 2')).toBe('half light part 2');
  });

  it('treats different songs as different', () => {
    expect(normalizeForMatch('Song One')).not.toBe(normalizeForMatch('Song Two'));
  });
});

describe('normalizeArtist', () => {
  it('ignores a leading "the"', () => {
    expect(normalizeArtist('The Band')).toBe('band');
    expect(normalizeArtist('Band')).toBe('band');
  });
  it('keeps "the" inside a name and names that are only "the"', () => {
    expect(normalizeArtist('Bathe The Band')).toBe('bathe the band');
    expect(normalizeArtist('The')).toBe('the');
  });
});

describe('cleanComment', () => {
  it('treats missing and blank as no comment', () => {
    for (const v of [undefined, null, '', '   ', '\u0007']) {
      expect(cleanComment(v)).toEqual({ ok: true, value: null });
    }
  });
  it('trims and removes control characters, keeping new lines', () => {
    expect(cleanComment('  hi\u0000 there\nfriend ')).toEqual({
      ok: true,
      value: 'hi there\nfriend',
    });
  });
  it('allows exactly the maximum and refuses one more', () => {
    expect(cleanComment('a'.repeat(COMMENT_MAX_LENGTH)).ok).toBe(true);
    expect(cleanComment('a'.repeat(COMMENT_MAX_LENGTH + 1)).ok).toBe(false);
  });
  it('counts characters, not UTF-16 units', () => {
    expect(cleanComment('😀'.repeat(COMMENT_MAX_LENGTH)).ok).toBe(true);
  });
  it('refuses non-text', () => {
    expect(cleanComment(5).ok).toBe(false);
  });
});

describe('cleanArtist', () => {
  it('is optional but never blank', () => {
    expect(cleanArtist(undefined)).toEqual({ ok: true, value: null });
    expect(cleanArtist('  ').ok).toBe(false);
  });
  it('collapses spaces and enforces the length', () => {
    expect(cleanArtist(' A   B ')).toEqual({ ok: true, value: 'A B' });
    expect(cleanArtist('a'.repeat(ARTIST_MAX_LENGTH)).ok).toBe(true);
    expect(cleanArtist('a'.repeat(ARTIST_MAX_LENGTH + 1)).ok).toBe(false);
    expect(cleanArtist(3).ok).toBe(false);
  });
});

describe('SUBMISSION_ID_FORMAT', () => {
  it('accepts generated-looking IDs only', () => {
    expect(SUBMISSION_ID_FORMAT.test('s_abcdefghijklmnop')).toBe(true);
    for (const bad of ['s_short', 'x_abcdefghijklmnop', 's_abc/defghijklmnop', '']) {
      expect(SUBMISSION_ID_FORMAT.test(bad)).toBe(false);
    }
  });
});
