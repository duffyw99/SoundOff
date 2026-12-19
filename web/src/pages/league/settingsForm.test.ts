import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS } from '@soundoff/shared';
import { parseForm, toForm } from './settingsForm';

const form = () => toForm('Friday Picks', DEFAULT_LEAGUE_SETTINGS);

describe('settings form', () => {
  it('round-trips the defaults', () => {
    const result = parseForm(form(), DEFAULT_LEAGUE_SETTINGS);
    expect(result).toEqual({ ok: true, name: 'Friday Picks', settings: DEFAULT_LEAGUE_SETTINGS });
  });

  it('converts minutes to seconds and cleans country codes', () => {
    const result = parseForm(
      { ...form(), maxSongMinutes: '5', memberRegions: 'us, ca  gb, us' },
      DEFAULT_LEAGUE_SETTINGS,
    );
    expect(result.ok && result.settings.maxSongSeconds).toBe(300);
    expect(result.ok && result.settings.memberRegions).toEqual(['US', 'CA', 'GB']);
  });

  it('points at the fields that are wrong', () => {
    const result = parseForm(
      { ...form(), name: ' ', rounds: 'abc', perSongCap: '50', votingDays: '99' },
      DEFAULT_LEAGUE_SETTINGS,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual([
        'name',
        'perSongCap',
        'rounds',
        'votingDays',
      ]);
    }
  });

  it('requires a downvote pool only when downvotes are on', () => {
    const off = parseForm({ ...form(), downvotePool: '' }, DEFAULT_LEAGUE_SETTINGS);
    expect(off.ok).toBe(true);
    const on = parseForm(
      { ...form(), downvotesEnabled: true, downvotePool: '' },
      DEFAULT_LEAGUE_SETTINGS,
    );
    expect(on.ok || Object.keys(on.errors)).toEqual(['downvotePool']);
  });
});

describe('pacing and theme style', () => {
  it('start from the league’s settings', () => {
    const f = toForm('Friday Picks', {
      ...DEFAULT_LEAGUE_SETTINGS,
      pacing: 'dynamic',
      themeStyle: 'kingOfTheHill',
    });
    expect([f.pacing, f.themeStyle]).toEqual(['dynamic', 'kingOfTheHill']);
  });

  it('are sent back as chosen', () => {
    const result = parseForm(
      { ...form(), pacing: 'dynamic', themeStyle: 'kingOfTheHill' },
      DEFAULT_LEAGUE_SETTINGS,
    );
    expect(result.ok && [result.settings.pacing, result.settings.themeStyle]).toEqual([
      'dynamic',
      'kingOfTheHill',
    ]);
  });
});
