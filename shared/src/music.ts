/**
 * What the app knows about a song a player pastes (FR-5.1 to FR-5.3, FR-5.6). These shapes are
 * provider-neutral: the server fills them from YouTube today, and the web app only ever sees them.
 */
import type { VideoBlocker, VideoWarning } from './youtubeVideo';

export type TrackWarning = VideoWarning;

/** Why a pasted link cannot be used. The first group is about the link, the second about the video. */
export type TrackRejection =
  | 'invalid-link' // not a usable link at all
  | 'unsupported-link' // a link, but not to a supported service
  | 'playlist' // a playlist, not one song
  | 'not-a-video' // a supported service, but not a single video
  | VideoBlocker;

export interface TrackInfo {
  provider: 'youtube';
  /** The provider's ID for the song (the YouTube video ID). Two submissions with the same ID are duplicates. */
  trackId: string;
  /** A canonical link to the song. */
  url: string;
  title: string;
  /** A best guess at the artist, which the player can edit (FR-5.6). */
  artist: string;
  /** The channel that uploaded it, as the provider names it. */
  channelTitle: string;
  /** Null when the provider did not say. */
  durationSeconds: number | null;
  thumbnailUrl: string;
  warnings: TrackWarning[];
}

/** YouTube serves a small preview image for every video at a predictable address. */
export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

/**
 * Turns a YouTube channel name into a likely artist name: auto-generated "Artist - Topic"
 * channels and "ArtistVEVO" channels lose the suffix. A name that is nothing but the suffix is
 * left alone.
 */
export function suggestArtist(channelTitle: string): string {
  const name = channelTitle.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const cleaned = name
    .replace(/\s*-\s*Topic$/iu, '')
    .replace(/\s*VEVO$/iu, '')
    .trim();
  return cleaned.length > 0 ? cleaned : name;
}
