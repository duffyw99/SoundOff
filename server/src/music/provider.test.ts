import { describe, expect, it } from 'vitest';
import { FAKE_VIDEOS, createFakeProvider } from './fake';
import { MusicUnavailableError, createProvider, type LookupOptions } from './provider';
import { createYouTubeProvider } from './youtube';
import type { FetchLike } from '../youtube/videosApi';

const KEY = 'test-key-not-a-real-secret';
const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const options: LookupOptions = { maxDurationSeconds: 600, regions: [] };
const fake = createFakeProvider();

async function reject(input: string, opts: LookupOptions = options) {
  const result = await fake.lookup(input, opts);
  if (result.ok) throw new Error('expected a rejection');
  return result;
}

describe('lookup: accepted songs', () => {
  it('returns the song with a cleaned artist, a canonical link and a thumbnail', async () => {
    const result = await fake.lookup(watch(FAKE_VIDEOS.good.id), options);
    expect(result).toEqual({
      ok: true,
      track: {
        provider: 'youtube',
        trackId: FAKE_VIDEOS.good.id,
        url: watch(FAKE_VIDEOS.good.id),
        title: 'Fake Song One',
        artist: 'Fake Artist',
        channelTitle: 'Fake Artist - Topic',
        durationSeconds: 210,
        thumbnailUrl: `https://i.ytimg.com/vi/${FAKE_VIDEOS.good.id}/mqdefault.jpg`,
        warnings: [],
      },
    });
  });

  it('cleans VEVO channel names', async () => {
    const result = await fake.lookup(watch(FAKE_VIDEOS.good2.id), options);
    expect(result.ok && result.track.artist).toBe('AnotherFakeArtist');
  });

  it('accepts share links and short links', async () => {
    const id = FAKE_VIDEOS.good.id;
    for (const input of [`https://youtu.be/${id}`, `https://m.youtube.com/watch?v=${id}&t=5`]) {
      const result = await fake.lookup(input, options);
      expect(result.ok && result.track.url).toBe(watch(id));
    }
  });

  it('passes warnings through and leaves duration empty when unknown', async () => {
    const unlisted = await fake.lookup(watch(FAKE_VIDEOS.unlisted.id), options);
    expect(unlisted.ok && unlisted.track.warnings).toContain('unlisted');
    const none = await fake.lookup(watch(FAKE_VIDEOS.noDuration.id), options);
    expect(none.ok && none.track.durationSeconds).toBeNull();
    expect(none.ok && none.track.warnings).toContain('duration-unknown');
  });
});

describe('lookup: rejected songs', () => {
  it('not found', async () => {
    const r = await reject(watch('doesNotExis'));
    expect(r.reason).toBe('not-found');
    expect(r.message).toMatch(/could not find/i);
  });
  it('private', async () => {
    expect((await reject(watch(FAKE_VIDEOS.private.id))).reason).toBe('private');
  });
  it('not embeddable', async () => {
    const r = await reject(watch(FAKE_VIDEOS.notEmbeddable.id));
    expect(r.reason).toBe('not-embeddable');
    expect(r.message).toMatch(/other apps/);
  });
  it('live', async () => {
    expect((await reject(watch(FAKE_VIDEOS.live.id))).reason).toBe('live-or-upcoming');
  });
  it('too long, naming the league limit in minutes', async () => {
    const r = await reject(watch(FAKE_VIDEOS.long.id));
    expect(r.reason).toBe('too-long');
    expect(r.message).toContain('10 minutes');
    const one = await reject(watch(FAKE_VIDEOS.long.id), { ...options, maxDurationSeconds: 60 });
    expect(one.message).toContain('1 minute.');
  });
  it('accepts a song exactly at the limit', async () => {
    const r = await fake.lookup(watch(FAKE_VIDEOS.good.id), {
      ...options,
      maxDurationSeconds: 210,
    });
    expect(r.ok).toBe(true);
  });
});

describe('lookup: regions', () => {
  it('refuses a song blocked in any member region', async () => {
    const r = await reject(watch(FAKE_VIDEOS.blockedDe.id), { ...options, regions: ['US', 'DE'] });
    expect(r.reason).toBe('region-blocked');
    const us = await reject(watch(FAKE_VIDEOS.usOnly.id), { ...options, regions: ['US', 'GB'] });
    expect(us.reason).toBe('region-blocked');
  });
  it('accepts when every member region can play it, with no region warning', async () => {
    const r = await fake.lookup(watch(FAKE_VIDEOS.usOnly.id), { ...options, regions: ['US'] });
    expect(r.ok).toBe(true);
    expect(r.ok && r.track.warnings).not.toContain('region-restricted');
  });
  it('accepts but warns when no regions are known', async () => {
    const r = await fake.lookup(watch(FAKE_VIDEOS.usOnly.id), options);
    expect(r.ok && r.track.warnings).toContain('region-restricted');
  });
});

describe('lookup: bad links', () => {
  const cases: [string, string, string][] = [
    ['', 'invalid-link', 'Paste a YouTube link.'],
    ['hello', 'invalid-link', 'does not look like a YouTube link'],
    ['https://example.com/watch?v=abcdefghijk', 'unsupported-link', 'Only YouTube'],
    ['https://www.youtube.com/playlist?list=PL123', 'playlist', 'playlist'],
    ['https://www.youtube.com/', 'not-a-video', 'does not point to a video'],
    ['https://www.youtube.com/watch?v=short', 'not-a-video', 'incomplete'],
  ];
  it.each(cases)('%j → %s', async (input, reason, text) => {
    const r = await reject(input);
    expect(r.reason).toBe(reason);
    expect(r.message).toContain(text);
  });
  it('does not ask the service for a bad link', async () => {
    let calls = 0;
    const provider = createProvider('fake', async () => {
      calls += 1;
      return undefined;
    });
    await provider.lookup('nonsense', options);
    expect(calls).toBe(0);
  });
});

describe('YouTube provider', () => {
  const okFetch =
    (items: unknown[], seen: URL[] = []): FetchLike =>
    async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({ items }) };
    };

  it('makes exactly one videos.list call per lookup and never search', async () => {
    const seen: URL[] = [];
    const provider = createYouTubeProvider({
      apiKey: KEY,
      fetchImpl: okFetch([FAKE_VIDEOS.good], seen),
    });
    const r = await provider.lookup(watch(FAKE_VIDEOS.good.id), options);
    expect(r.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.pathname).toMatch(/videos$/);
    expect(seen[0]?.searchParams.get('id')).toBe(FAKE_VIDEOS.good.id);
  });

  it('reports a video YouTube does not return as not found', async () => {
    const provider = createYouTubeProvider({ apiKey: KEY, fetchImpl: okFetch([]) });
    const r = await provider.lookup(watch('abcdefghijk'), options);
    expect(!r.ok && r.reason).toBe('not-found');
  });

  it('is unavailable when the quota is used up', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'x', errors: [{ reason: 'quotaExceeded' }] } }),
    });
    const provider = createYouTubeProvider({ apiKey: KEY, fetchImpl });
    const error = await provider.lookup(watch('abcdefghijk'), options).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MusicUnavailableError);
    expect((error as Error).message).toMatch(/daily limit/);
  });

  it('is unavailable on network failure, and the key never appears in the error', async () => {
    const fetchImpl: FetchLike = async (url) => {
      throw new Error(`failed ${url.toString()}`);
    };
    const provider = createYouTubeProvider({ apiKey: KEY, fetchImpl });
    const error = (await provider
      .lookup(watch('abcdefghijk'), options)
      .catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(MusicUnavailableError);
    expect(JSON.stringify([error.message, String(error.cause), error.stack])).not.toContain(KEY);
  });

  it('is unavailable on a server error', async () => {
    const fetchImpl: FetchLike = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const provider = createYouTubeProvider({ apiKey: KEY, fetchImpl });
    await expect(provider.lookup(watch('abcdefghijk'), options)).rejects.toBeInstanceOf(
      MusicUnavailableError,
    );
  });
});

describe('fake catalogue', () => {
  it('uses valid video IDs, so each entry reaches the checks it is there to test', () => {
    for (const video of Object.values(FAKE_VIDEOS)) expect(video.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });
});
