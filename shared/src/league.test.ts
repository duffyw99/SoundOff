import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS, resolveLeagueSettings } from './index';

describe('resolveLeagueSettings', () => {
  it('returns the defaults for no input', () => {
    for (const input of [undefined, null, {}]) {
      expect(resolveLeagueSettings(input)).toEqual({ ok: true, value: DEFAULT_LEAGUE_SETTINGS });
    }
  });

  it('applies a partial change over the defaults', () => {
    const result = resolveLeagueSettings({ rounds: 12, songsPerPlayer: 2 });
    expect(result).toEqual({
      ok: true,
      value: { ...DEFAULT_LEAGUE_SETTINGS, rounds: 12, songsPerPlayer: 2 },
    });
  });

  it('does not change the defaults object', () => {
    const before = JSON.stringify(DEFAULT_LEAGUE_SETTINGS);
    resolveLeagueSettings({ rounds: 5, memberRegions: ['US'] });
    expect(JSON.stringify(DEFAULT_LEAGUE_SETTINGS)).toBe(before);
  });

  it('can be applied over existing settings, for edits', () => {
    const existing = { ...DEFAULT_LEAGUE_SETTINGS, rounds: 20 };
    const result = resolveLeagueSettings({ votingDays: 5 }, existing);
    expect(result).toEqual({ ok: true, value: { ...existing, votingDays: 5 } });
  });

  it.each([
    ['rounds', 0],
    ['rounds', 101],
    ['rounds', 2.5],
    ['songsPerPlayer', 0],
    ['songsPerPlayer', 11],
    ['upvotePool', 0],
    ['upvotePool', 101],
    ['perSongCap', 0],
    ['submissionDays', 0],
    ['submissionDays', 15],
    ['votingDays', 15],
    ['maxSongSeconds', 59],
    ['maxSongSeconds', 3601],
    ['rounds', '10'],
    ['rounds', null],
  ])('rejects %s = %j', (key, value) => {
    const result = resolveLeagueSettings({ [key]: value });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain(key);
  });

  it.each([
    ['rounds', 1],
    ['rounds', 100],
    ['songsPerPlayer', 10],
    ['upvotePool', 100],
    ['submissionDays', 14],
    ['maxSongSeconds', 3600],
  ])('accepts the limit %s = %j', (key, value) => {
    const extra = key === 'upvotePool' ? { perSongCap: 5 } : {};
    expect(resolveLeagueSettings({ [key]: value, ...extra }).ok).toBe(true);
  });

  it('does not let one song take more than the whole pool', () => {
    const result = resolveLeagueSettings({ upvotePool: 5, perSongCap: 6 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('perSongCap cannot be larger');
    expect(resolveLeagueSettings({ upvotePool: 5, perSongCap: 5 }).ok).toBe(true);
  });

  describe('downvotes', () => {
    it('require a pool when enabled', () => {
      expect(resolveLeagueSettings({ downvotesEnabled: true }).ok).toBe(false);
      const ok = resolveLeagueSettings({ downvotesEnabled: true, downvotePool: 3 });
      expect(ok).toMatchObject({ ok: true, value: { downvotesEnabled: true, downvotePool: 3 } });
    });

    it('force the pool to zero when disabled', () => {
      const result = resolveLeagueSettings({ downvotesEnabled: false, downvotePool: 7 });
      expect(result).toMatchObject({ ok: true, value: { downvotePool: 0 } });
    });
  });

  it('rejects unknown settings, so typos are noticed', () => {
    const result = resolveLeagueSettings({ upvotePol: 20 });
    expect(result).toEqual({ ok: false, errors: ['unknown setting "upvotePol"'] });
  });

  it.each([[[]], ['text'], [42], [true]])('rejects %j as settings', (input) => {
    expect(resolveLeagueSettings(input).ok).toBe(false);
  });

  it('checks the choice settings', () => {
    expect(resolveLeagueSettings({ commentVisibility: 'public' }).ok).toBe(false);
    expect(resolveLeagueSettings({ duplicateArtist: 'maybe' }).ok).toBe(false);
    expect(resolveLeagueSettings({ pacing: 'speedy' }).ok).toBe(false);
    expect(resolveLeagueSettings({ pacing: 'dynamic' })).toMatchObject({
      ok: true,
      value: { pacing: 'dynamic' },
    });
    expect(resolveLeagueSettings({ pacing: '' }).ok).toBe(false);
    expect(
      resolveLeagueSettings({ commentVisibility: 'hidden', duplicateArtist: 'block' }).ok,
    ).toBe(true);
  });

  describe('memberRegions', () => {
    it('accepts uppercase country codes and removes duplicates', () => {
      const result = resolveLeagueSettings({ memberRegions: ['US', 'CA', 'US'] });
      expect(result).toMatchObject({ ok: true, value: { memberRegions: ['US', 'CA'] } });
    });

    it.each([
      [['us']],
      [['USA']],
      [['U']],
      [[1]],
      ['US'],
      [
        Array(31)
          .fill('US')
          .map((c, i) => `${c}${i}`),
      ],
    ])('rejects %j', (regions) => {
      expect(resolveLeagueSettings({ memberRegions: regions }).ok).toBe(false);
    });
  });

  it('reports every problem at once', () => {
    const result = resolveLeagueSettings({ rounds: 0, votingDays: 99, bogus: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(3);
  });
});

describe('themeStyle setting', () => {
  it('defaults to admin and accepts kingOfTheHill', () => {
    expect(DEFAULT_LEAGUE_SETTINGS.themeStyle).toBe('admin');
    expect(resolveLeagueSettings({ themeStyle: 'kingOfTheHill' })).toMatchObject({
      ok: true,
      value: { themeStyle: 'kingOfTheHill' },
    });
  });

  it('refuses any other value', () => {
    for (const bad of ['winner', '', 1, null]) {
      expect(resolveLeagueSettings({ themeStyle: bad }).ok).toBe(false);
    }
  });

  it('treats a league saved before the setting existed as admin style', () => {
    const old: Record<string, unknown> = { ...DEFAULT_LEAGUE_SETTINGS };
    delete old.themeStyle;
    const result = resolveLeagueSettings(
      { rounds: 12 },
      old as unknown as typeof DEFAULT_LEAGUE_SETTINGS,
    );
    expect(result).toMatchObject({ ok: true, value: { rounds: 12, themeStyle: 'admin' } });
  });
});
