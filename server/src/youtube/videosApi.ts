import type { YouTubeVideoResource } from '@soundoff/shared';

const DEFAULT_BASE_URL = 'https://www.googleapis.com/youtube/v3/videos';

/** `videos.list` accepts at most 50 IDs per request and costs 1 quota unit per request. */
export const MAX_IDS_PER_REQUEST = 50;

/** How long one call to the YouTube API may take before it is given up on. */
const REQUEST_TIMEOUT_MS = 8000;

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type FetchLike = (url: URL) => Promise<FetchResponseLike>;

export interface FetchVideosOptions {
  apiKey: string;
  /** Override for tests. Defaults to the global `fetch`. */
  fetchImpl?: FetchLike;
  /** Override for tests. Defaults to the real YouTube Data API endpoint. */
  baseUrl?: string;
}

export interface FetchVideosResult {
  /** Videos the API returned. IDs that are missing were not found, are private, or are deleted. */
  videos: Map<string, YouTubeVideoResource>;
  /** Number of API requests made. Each costs 1 quota unit. */
  apiCalls: number;
}

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly reason: string | undefined;

  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = 'YouTubeApiError';
    this.status = status;
    this.reason = reason;
  }
}

function toApiError(status: number, body: unknown): YouTubeApiError {
  let message = 'unknown error';
  let reason: string | undefined;
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error = (body as { error?: { message?: unknown; errors?: { reason?: unknown }[] } })
      .error;
    if (typeof error?.message === 'string') message = error.message;
    const first = error?.errors?.[0]?.reason;
    if (typeof first === 'string') reason = first;
  }
  // The request URL (which contains the API key) is deliberately never included here.
  return new YouTubeApiError(`YouTube API error ${status}: ${message}`, status, reason);
}

function extractItems(body: unknown): YouTubeVideoResource[] {
  if (typeof body !== 'object' || body === null || !('items' in body)) return [];
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is YouTubeVideoResource =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { id?: unknown }).id === 'string',
  );
}

/**
 * Looks up video metadata in batches of up to 50 IDs (parts: snippet, contentDetails, status).
 * Duplicate IDs are looked up once.
 */
export async function fetchVideos(
  ids: readonly string[],
  options: FetchVideosOptions,
): Promise<FetchVideosResult> {
  // Without a time limit a stuck connection would hold a request open until Cloud Run gives up.
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((url) => fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  const unique = [...new Set(ids)];
  const videos = new Map<string, YouTubeVideoResource>();
  let apiCalls = 0;

  for (let i = 0; i < unique.length; i += MAX_IDS_PER_REQUEST) {
    const chunk = unique.slice(i, i + MAX_IDS_PER_REQUEST);
    const url = new URL(options.baseUrl ?? DEFAULT_BASE_URL);
    url.searchParams.set('part', 'snippet,contentDetails,status');
    url.searchParams.set('id', chunk.join(','));
    url.searchParams.set('key', options.apiKey);

    let response: FetchResponseLike;
    try {
      response = await fetchImpl(url);
    } catch {
      // Do not pass the underlying error along: it could echo the request URL.
      throw new Error('Network error while calling the YouTube API');
    }
    apiCalls += 1;

    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw toApiError(response.status, body);
    for (const item of extractItems(body)) videos.set(item.id, item);
  }

  return { videos, apiCalls };
}
