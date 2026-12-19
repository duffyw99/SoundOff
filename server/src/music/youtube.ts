import { MusicUnavailableError, createProvider, type MusicProvider } from './provider';
import { YouTubeApiError, fetchVideos, type FetchLike } from '../youtube/videosApi';

export interface YouTubeProviderOptions {
  apiKey: string;
  /** For tests. */
  fetchImpl?: FetchLike;
  baseUrl?: string;
}

/**
 * The real provider: one `videos.list` call per lookup (1 quota unit; never `search.list`,
 * rule 8). Any trouble talking to YouTube becomes `MusicUnavailableError`, whose message is fixed
 * text. Details are logged by the caller from `cause`, which never contains the API key.
 */
export function createYouTubeProvider(options: YouTubeProviderOptions): MusicProvider {
  return createProvider('youtube', async (videoId) => {
    try {
      const { videos } = await fetchVideos([videoId], {
        apiKey: options.apiKey,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
      });
      return videos.get(videoId);
    } catch (error) {
      const quota = error instanceof YouTubeApiError && error.reason === 'quotaExceeded';
      throw new MusicUnavailableError(
        quota ? 'Song lookup has reached its daily limit. Please try again tomorrow.' : undefined,
        { cause: error },
      );
    }
  });
}
