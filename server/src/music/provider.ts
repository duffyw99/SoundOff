import {
  assessVideo,
  parseIsoDuration,
  parseYouTubeUrl,
  suggestArtist,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
  type TrackInfo,
  type TrackRejection,
  type VideoBlocker,
  type YouTubeParseFailure,
  type YouTubeVideoResource,
} from '@soundoff/shared';

/**
 * The seam between the game and a music service (rule 7 in CLAUDE.md). The rest of the server
 * talks to this interface and never to YouTube directly, so a second service later means a second
 * implementation and no changes elsewhere.
 */
export interface LookupOptions {
  /** Songs longer than this are refused (FR-5.9). */
  maxDurationSeconds: number;
  /** Country codes where league members live. A song blocked in any of them is refused (FR-5.2). */
  regions: readonly string[];
}

export type LookupResult =
  { ok: true; track: TrackInfo } | { ok: false; reason: TrackRejection; message: string };

export interface MusicProvider {
  /** Which implementation this is, for logs. */
  readonly kind: 'youtube' | 'fake' | 'unconfigured';
  /**
   * Checks a pasted link and returns the song, or says why it cannot be used. A link or song that
   * cannot be used is an ordinary result. Throws `MusicUnavailableError` only when the service
   * itself cannot be asked (not set up, quota used up, network trouble).
   */
  lookup(input: string, options: LookupOptions): Promise<LookupResult>;
}

/** The music service could not be asked. Safe to show `message`; it never contains a key. */
export class MusicUnavailableError extends Error {
  constructor(
    message = 'Song lookup is not available right now. Please try again later.',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'MusicUnavailableError';
  }
}

const LINK_MESSAGES: Record<YouTubeParseFailure, [TrackRejection, string]> = {
  empty: ['invalid-link', 'Paste a YouTube link.'],
  'too-long': ['invalid-link', 'That does not look like a YouTube link.'],
  'invalid-url': ['invalid-link', 'That does not look like a YouTube link.'],
  'unsupported-host': ['unsupported-link', 'Only YouTube links work for now.'],
  'playlist-without-video': [
    'playlist',
    'That link is a playlist. Open the song itself and share its link.',
  ],
  'no-video-id': ['not-a-video', 'That link does not point to a video.'],
  'invalid-id': ['not-a-video', 'That video link looks incomplete. Copy it again.'],
};

/** Order matters: the first blocker found is the one the player is told about. */
const BLOCKER_ORDER: VideoBlocker[] = [
  'not-found',
  'private',
  'not-embeddable',
  'live-or-upcoming',
  'too-long',
  'region-blocked',
];

function blockerMessage(blocker: VideoBlocker, maxDurationSeconds: number): string {
  switch (blocker) {
    case 'not-found':
      return 'We could not find that video. It may be private or deleted.';
    case 'private':
      return 'That video is private.';
    case 'not-embeddable':
      return 'The owner of that video does not allow it to play in other apps. Pick another upload of the song.';
    case 'live-or-upcoming':
      return 'Live streams and premieres cannot be used. Pick a regular upload.';
    case 'too-long': {
      const minutes = Math.floor(maxDurationSeconds / 60);
      return `That video is longer than this league’s limit of ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    }
    case 'region-blocked':
      return 'That video is blocked in a country where someone in your league lives. Pick another upload.';
  }
}

/**
 * Builds a provider from a function that fetches one video's metadata. The checks (link shape,
 * embeddable, length, regions) are the same whatever supplies the metadata, so the real YouTube
 * provider and the fake one used in tests and local development share all of this.
 */
export function createProvider(
  kind: MusicProvider['kind'],
  fetchVideo: (videoId: string) => Promise<YouTubeVideoResource | undefined>,
): MusicProvider {
  return {
    kind,
    async lookup(input, options): Promise<LookupResult> {
      const parsed = parseYouTubeUrl(input);
      if (!parsed.ok) {
        const [reason, message] = LINK_MESSAGES[parsed.reason];
        return { ok: false, reason, message };
      }

      const video = await fetchVideo(parsed.videoId);

      const base = assessVideo(video, { maxDurationSeconds: options.maxDurationSeconds });
      let blockers = base.blockers;
      let warnings = base.warnings;
      if (video && options.regions.length > 0) {
        // Every member's country is checked, so the "might not play everywhere" warning no longer applies.
        warnings = warnings.filter((w) => w !== 'region-restricted');
        const blockedSomewhere = options.regions.some((region) =>
          assessVideo(video, { region }).blockers.includes('region-blocked'),
        );
        if (blockedSomewhere) blockers = [...blockers, 'region-blocked'];
      }

      const first = BLOCKER_ORDER.find((b) => blockers.includes(b));
      if (first) {
        return {
          ok: false,
          reason: first,
          message: blockerMessage(first, options.maxDurationSeconds),
        };
      }

      const channelTitle = video?.snippet?.channelTitle?.trim() ?? '';
      const duration = video?.contentDetails?.duration;
      const track: TrackInfo = {
        provider: 'youtube',
        trackId: parsed.videoId,
        url: youtubeWatchUrl(parsed.videoId),
        title: video?.snippet?.title?.trim() || 'Untitled',
        artist: suggestArtist(channelTitle),
        channelTitle,
        durationSeconds: duration === undefined ? null : parseIsoDuration(duration),
        thumbnailUrl: youtubeThumbnailUrl(parsed.videoId),
        warnings,
      };
      return { ok: true, track };
    },
  };
}
