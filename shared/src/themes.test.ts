import { describe, expect, it } from 'vitest';
import {
  KING_OF_THE_HILL_OFFSET,
  THEME_CATEGORY_LABELS,
  THEME_DESCRIPTION_MAX,
  THEME_PRESETS,
  THEME_TITLE_MAX,
  needsAutomaticTheme,
  normalizeTheme,
  pickAutomaticTheme,
  themeEditor,
} from './index';
import type { RoundPhase, ThemeEditQuery, ThemeRoundFacts } from './index';

describe('preset library', () => {
  it('has unique ids and titles, and every entry fits the limits', () => {
    expect(new Set(THEME_PRESETS.map((p) => p.id)).size).toBe(THEME_PRESETS.length);
    expect(new Set(THEME_PRESETS.map((p) => p.title.toLowerCase())).size).toBe(
      THEME_PRESETS.length,
    );
    for (const preset of THEME_PRESETS) {
      expect(normalizeTheme(preset), preset.id).toEqual({
        ok: true,
        value: { title: preset.title, description: preset.description },
      });
    }
  });

  it('covers all four categories with a useful number of themes each', () => {
    for (const category of Object.keys(THEME_CATEGORY_LABELS)) {
      expect(
        THEME_PRESETS.filter((p) => p.category === category).length,
        category,
      ).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('normalizeTheme', () => {
  it('requires a title and cleans whitespace', () => {
    expect(normalizeTheme({ title: '  Rainy   drive ' })).toEqual({
      ok: true,
      value: { title: 'Rainy drive', description: '' },
    });
    expect(normalizeTheme({ title: '   ' })).toEqual({
      ok: false,
      field: 'title',
      reason: 'empty',
    });
    expect(normalizeTheme({ title: 5 })).toMatchObject({ ok: false, field: 'title' });
  });

  it('treats a blank description as none, and refuses markup or too-long text', () => {
    expect(normalizeTheme({ title: 'A', description: '   ' })).toMatchObject({ ok: true });
    expect(normalizeTheme({ title: 'A', description: null })).toMatchObject({ ok: true });
    expect(normalizeTheme({ title: '<b>A</b>' })).toMatchObject({
      ok: false,
      reason: 'invalid-characters',
    });
    expect(normalizeTheme({ title: 'x'.repeat(THEME_TITLE_MAX + 1) })).toMatchObject({
      reason: 'too-long',
    });
    expect(
      normalizeTheme({ title: 'A', description: 'x'.repeat(THEME_DESCRIPTION_MAX + 1) }),
    ).toMatchObject({
      ok: false,
      field: 'description',
      reason: 'too-long',
    });
    expect(normalizeTheme({ title: 'A', description: 42 })).toMatchObject({
      ok: false,
      field: 'description',
    });
  });
});

/** Rounds 1..n with the given phases; winners by round number. */
function rounds(phases: RoundPhase[], winners: Record<number, string> = {}): ThemeRoundFacts[] {
  return phases.map((phase, i) => ({ index: i + 1, phase, winnerUserId: winners[i + 1] }));
}
const query = (
  over: Partial<ThemeEditQuery> & Pick<ThemeEditQuery, 'roundIndex'>,
): ThemeEditQuery => ({
  style: 'kingOfTheHill',
  userId: 'winner1',
  userIsAdmin: false,
  rounds: rounds(['revealed', 'submission', 'scheduled', 'scheduled'], { 1: 'winner1' }),
  ...over,
});

describe('themeEditor', () => {
  it('uses an offset of two rounds', () => {
    expect(KING_OF_THE_HILL_OFFSET).toBe(2);
  });

  it('lets the winner of round 1 set round 3 during round 2', () => {
    expect(themeEditor(query({ roundIndex: 3 }))).toBe('winner');
  });

  it('does not let the winner set round 2 (admins do that) or round 4 (not yet their turn)', () => {
    expect(themeEditor(query({ roundIndex: 2 }))).toBeNull(); // already open anyway
    expect(themeEditor(query({ roundIndex: 4 }))).toBeNull(); // belongs to the winner of round 2
  });

  it('never gives rounds 1 and 2 to a winner', () => {
    const early = rounds(['scheduled', 'scheduled', 'scheduled'], { 1: 'winner1', 2: 'winner1' });
    expect(themeEditor(query({ roundIndex: 1, rounds: early }))).toBeNull();
    expect(themeEditor(query({ roundIndex: 2, rounds: early }))).toBeNull();
    expect(themeEditor(query({ roundIndex: 1, rounds: early, userIsAdmin: true }))).toBe('admin');
  });

  it('refuses anyone who is not that winner', () => {
    expect(themeEditor(query({ roundIndex: 3, userId: 'someone-else' }))).toBeNull();
  });

  it('waits until the source round is revealed', () => {
    const notYet = rounds(['voting', 'scheduled', 'scheduled'], { 1: 'winner1' });
    expect(themeEditor(query({ roundIndex: 3, rounds: notYet }))).toBeNull();
  });

  it('closes when the target round opens', () => {
    const open = rounds(['revealed', 'voting', 'submission', 'scheduled'], { 1: 'winner1' });
    expect(themeEditor(query({ roundIndex: 3, rounds: open }))).toBeNull();
    const done = rounds(['revealed', 'revealed', 'revealed', 'scheduled'], { 1: 'winner1' });
    expect(themeEditor(query({ roundIndex: 3, rounds: done }))).toBeNull();
  });

  it('gives nothing to a winner when the round had no winner (void) or an unknown round', () => {
    const noWinner = rounds(['revealed', 'submission', 'scheduled']);
    expect(themeEditor(query({ roundIndex: 3, rounds: noWinner }))).toBeNull();
    expect(themeEditor(query({ roundIndex: 9 }))).toBeNull();
    expect(themeEditor(query({ roundIndex: 3, userId: '', rounds: noWinner }))).toBeNull();
  });

  it('lets admins set any round that has not opened, in either style, and none that has', () => {
    for (const style of ['admin', 'kingOfTheHill'] as const) {
      const base = { style, userIsAdmin: true, userId: 'admin1' };
      expect(themeEditor(query({ ...base, roundIndex: 3 }))).toBe('admin');
      expect(themeEditor(query({ ...base, roundIndex: 4 }))).toBe('admin');
      expect(themeEditor(query({ ...base, roundIndex: 2 }))).toBeNull(); // opened
      expect(themeEditor(query({ ...base, roundIndex: 1 }))).toBeNull(); // revealed
    }
  });

  it('gives a winner nothing in an admin-style league', () => {
    expect(themeEditor(query({ roundIndex: 3, style: 'admin' }))).toBeNull();
  });
});

describe('automatic theme', () => {
  it('is needed only for a round that has opened without a theme', () => {
    expect(needsAutomaticTheme({ phase: 'scheduled', theme: null })).toBe(false);
    expect(needsAutomaticTheme({ phase: 'submission', theme: null })).toBe(true);
    expect(needsAutomaticTheme({ phase: 'submission' })).toBe(true);
    expect(needsAutomaticTheme({ phase: 'voting', theme: { title: '  ', description: '' } })).toBe(
      true,
    );
    expect(
      needsAutomaticTheme({ phase: 'submission', theme: { title: 'Set', description: '' } }),
    ).toBe(false);
  });

  it('picks the same preset for the same league and round every time', () => {
    const a = pickAutomaticTheme(THEME_PRESETS, [], 'league-1:3');
    for (let i = 0; i < 5; i++)
      expect(pickAutomaticTheme(THEME_PRESETS, [], 'league-1:3')).toEqual(a);
  });

  it('skips presets the league already used, ignoring case', () => {
    const seed = 'league-1:3';
    const first = pickAutomaticTheme(THEME_PRESETS, [], seed);
    const second = pickAutomaticTheme(THEME_PRESETS, [first.title.toUpperCase()], seed);
    expect(second.id).not.toBe(first.id);
  });

  it('reuses presets once every one has been used, and spreads across rounds', () => {
    const all = THEME_PRESETS.map((p) => p.title);
    expect(THEME_PRESETS).toContainEqual(pickAutomaticTheme(THEME_PRESETS, all, 'x'));
    const picks = new Set(
      Array.from(
        { length: 30 },
        (_, i) => pickAutomaticTheme(THEME_PRESETS, [], `league-1:${i}`).id,
      ),
    );
    expect(picks.size).toBeGreaterThan(10);
  });

  it('refuses an empty library', () => {
    expect(() => pickAutomaticTheme([], [], 'x')).toThrow();
  });
});
