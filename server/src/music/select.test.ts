import { describe, expect, it } from 'vitest';
import { MusicUnavailableError } from './provider';
import { selectMusicProvider } from './select';

const opts = { maxDurationSeconds: 600, regions: [] };
const link = 'https://www.youtube.com/watch?v=fakeGood001';

describe('selectMusicProvider', () => {
  it('uses YouTube when a key is set', () => {
    const s = selectMusicProvider({ YOUTUBE_API_KEY: 'a-test-key', NODE_ENV: 'production' });
    expect(s.provider.kind).toBe('youtube');
    expect(s.warnings).toEqual([]);
  });

  it('falls back to the fake in development when the key is missing or a placeholder', () => {
    for (const YOUTUBE_API_KEY of [undefined, '', '  ', 'replace-me']) {
      const s = selectMusicProvider({ YOUTUBE_API_KEY });
      expect(s.provider.kind).toBe('fake');
      expect(s.warnings).toHaveLength(1);
    }
  });

  it('starts in production without a key but refuses lookups clearly', async () => {
    for (const YOUTUBE_API_KEY of [undefined, 'replace-me']) {
      const s = selectMusicProvider({ NODE_ENV: 'production', YOUTUBE_API_KEY });
      expect(s.provider.kind).toBe('unconfigured');
      expect(s.warnings[0]).toMatch(/refused/);
      const error = await s.provider.lookup(link, opts).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MusicUnavailableError);
      expect((error as Error).message).toMatch(/not set up/);
    }
  });

  it('honours MUSIC_PROVIDER=fake outside production only', () => {
    expect(
      selectMusicProvider({ MUSIC_PROVIDER: 'fake', YOUTUBE_API_KEY: 'k' }).provider.kind,
    ).toBe('fake');
    expect(() => selectMusicProvider({ MUSIC_PROVIDER: 'fake', NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });

  it('MUSIC_PROVIDER=youtube without a key does not silently use the fake', () => {
    expect(selectMusicProvider({ MUSIC_PROVIDER: 'youtube' }).provider.kind).toBe('unconfigured');
  });

  it('rejects unknown provider names', () => {
    expect(() => selectMusicProvider({ MUSIC_PROVIDER: 'spotify' })).toThrow(/must be/);
  });
});
