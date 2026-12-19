import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_IDS_PER_REQUEST, YouTubeApiError, fetchVideos, type FetchLike } from './videosApi';

const KEY = 'test-key-not-a-real-secret';

function fakeFetch(handler: (url: URL) => { status?: number; body: unknown }): {
  fetchImpl: FetchLike;
  urls: URL[];
} {
  const urls: URL[] = [];
  const fetchImpl: FetchLike = async (url) => {
    urls.push(url);
    const { status = 200, body } = handler(url);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fetchImpl, urls };
}

/** Responds with one item per requested ID. */
const echoItems = (url: URL) => ({
  body: {
    items: (url.searchParams.get('id') ?? '')
      .split(',')
      .filter(Boolean)
      .map((id) => ({ id, status: { embeddable: true } })),
  },
});

const makeIds = (n: number) =>
  Array.from({ length: n }, (_, i) => `id${String(i).padStart(9, '0')}`);

describe('fetchVideos', () => {
  it('requests the three parts and sends the key and IDs', async () => {
    const { fetchImpl, urls } = fakeFetch(echoItems);
    await fetchVideos(['aaaaaaaaaaa', 'bbbbbbbbbbb'], { apiKey: KEY, fetchImpl });
    expect(urls).toHaveLength(1);
    const url = urls[0]!;
    expect(url.searchParams.get('part')).toBe('snippet,contentDetails,status');
    expect(url.searchParams.get('id')).toBe('aaaaaaaaaaa,bbbbbbbbbbb');
    expect(url.searchParams.get('key')).toBe(KEY);
  });

  it('batches into groups of 50', async () => {
    const { fetchImpl, urls } = fakeFetch(echoItems);
    const result = await fetchVideos(makeIds(120), { apiKey: KEY, fetchImpl });
    expect(MAX_IDS_PER_REQUEST).toBe(50);
    expect(result.apiCalls).toBe(3);
    expect(urls.map((u) => u.searchParams.get('id')!.split(',').length)).toEqual([50, 50, 20]);
    expect(result.videos.size).toBe(120);
  });

  it('looks up duplicate IDs once', async () => {
    const { fetchImpl, urls } = fakeFetch(echoItems);
    const result = await fetchVideos(['aaaaaaaaaaa', 'aaaaaaaaaaa', 'bbbbbbbbbbb'], {
      apiKey: KEY,
      fetchImpl,
    });
    expect(urls[0]!.searchParams.get('id')).toBe('aaaaaaaaaaa,bbbbbbbbbbb');
    expect(result.videos.size).toBe(2);
  });

  it('makes no request for an empty list', async () => {
    const { fetchImpl, urls } = fakeFetch(echoItems);
    const result = await fetchVideos([], { apiKey: KEY, fetchImpl });
    expect(urls).toHaveLength(0);
    expect(result.apiCalls).toBe(0);
  });

  it('leaves out IDs that the API did not return', async () => {
    const { fetchImpl } = fakeFetch(() => ({ body: { items: [{ id: 'aaaaaaaaaaa' }] } }));
    const result = await fetchVideos(['aaaaaaaaaaa', 'bbbbbbbbbbb'], { apiKey: KEY, fetchImpl });
    expect([...result.videos.keys()]).toEqual(['aaaaaaaaaaa']);
  });

  it('ignores malformed items and malformed bodies', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      body: { items: [null, 'x', { noId: true }, { id: 42 }, { id: 'aaaaaaaaaaa' }] },
    }));
    const result = await fetchVideos(['aaaaaaaaaaa'], { apiKey: KEY, fetchImpl });
    expect([...result.videos.keys()]).toEqual(['aaaaaaaaaaa']);

    const { fetchImpl: odd } = fakeFetch(() => ({ body: 'not an object' }));
    expect((await fetchVideos(['aaaaaaaaaaa'], { apiKey: KEY, fetchImpl: odd })).videos.size).toBe(
      0,
    );
  });

  it('turns API errors into YouTubeApiError with the status and reason', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      status: 403,
      body: { error: { message: 'quota exceeded', errors: [{ reason: 'quotaExceeded' }] } },
    }));
    const error = await fetchVideos(['aaaaaaaaaaa'], { apiKey: KEY, fetchImpl }).catch((e) => e);
    expect(error).toBeInstanceOf(YouTubeApiError);
    expect(error.status).toBe(403);
    expect(error.reason).toBe('quotaExceeded');
    expect(error.message).toBe('YouTube API error 403: quota exceeded');
  });

  it('handles an error response that is not JSON', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('bad json');
      },
    });
    const error = await fetchVideos(['aaaaaaaaaaa'], { apiKey: KEY, fetchImpl }).catch((e) => e);
    expect(error).toBeInstanceOf(YouTubeApiError);
    expect(error.status).toBe(502);
  });

  it('never leaks the API key in error messages', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      status: 400,
      body: { error: { message: 'API key not valid', errors: [{ reason: 'keyInvalid' }] } },
    }));
    const apiError = await fetchVideos(['aaaaaaaaaaa'], { apiKey: KEY, fetchImpl }).catch((e) => e);
    expect(String(apiError.message)).not.toContain(KEY);

    const failing: FetchLike = async (url) => {
      throw new Error(`connect ECONNREFUSED ${url.toString()}`);
    };
    const networkError = await fetchVideos(['aaaaaaaaaaa'], {
      apiKey: KEY,
      fetchImpl: failing,
    }).catch((e) => e);
    expect(networkError).toBeInstanceOf(Error);
    expect(String(networkError.message)).not.toContain(KEY);
    expect(String(networkError.stack)).not.toContain(KEY);
  });

  it('uses a custom base URL when given', async () => {
    const { fetchImpl, urls } = fakeFetch(echoItems);
    await fetchVideos(['aaaaaaaaaaa'], {
      apiKey: KEY,
      fetchImpl,
      baseUrl: 'http://localhost:9999/videos',
    });
    expect(urls[0]!.origin).toBe('http://localhost:9999');
    expect(urls[0]!.pathname).toBe('/videos');
  });
});

describe('default request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives up on a stuck connection after a time limit', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', async (_url: unknown, init?: { signal?: AbortSignal }) => {
      signal = init?.signal;
      return { ok: true, status: 200, json: async () => ({ items: [] }) };
    });
    await fetchVideos(['abcdefghijk'], { apiKey: KEY });
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });
});
