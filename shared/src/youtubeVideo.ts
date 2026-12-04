/**
 * Playability checks on YouTube video metadata (FR-5.2, FR-5.3, FR-5.9).
 * Works on the subset of the `videos.list` response that SoundOff needs
 * (parts: snippet, contentDetails, status). Pure functions, no network access.
 */

export interface YouTubeVideoResource {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    liveBroadcastContent?: string; // 'none' | 'live' | 'upcoming'
  };
  contentDetails?: {
    duration?: string; // ISO 8601, for example "PT3M33S"
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
    contentRating?: { ytRating?: string };
  };
  status?: {
    embeddable?: boolean;
    privacyStatus?: string; // 'public' | 'unlisted' | 'private'
    uploadStatus?: string;
    madeForKids?: boolean;
  };
}

export type VideoBlocker =
  | 'not-found' // deleted, private, or the ID is wrong (videos.list returned nothing)
  | 'private'
  | 'not-embeddable' // the owner does not allow embedding, or the flag is missing
  | 'live-or-upcoming'
  | 'too-long'
  | 'region-blocked'; // blocked in the region we were asked about

export type VideoWarning =
  | 'region-restricted' // has regional restrictions, and no region was given to check against
  | 'age-restricted' // may fail to play in an embed (to be confirmed by testing)
  | 'unlisted'
  | 'duration-unknown';

export interface VideoAssessment {
  playable: boolean;
  blockers: VideoBlocker[];
  warnings: VideoWarning[];
}

export interface AssessOptions {
  /** ISO 3166-1 alpha-2 region of the viewer, for example "US". */
  region?: string;
  /** Reject videos longer than this (FR-5.9). */
  maxDurationSeconds?: number;
}

const DURATION_RE = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** Parses the ISO 8601 durations YouTube returns. Returns seconds, or null if unparseable. */
export function parseIsoDuration(iso: string): number | null {
  if (iso === 'P' || iso.endsWith('T')) return null;
  const match = DURATION_RE.exec(iso);
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  return (
    Number(days ?? 0) * 86400 +
    Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0)
  );
}

/** Decides whether a video can be submitted. Pass `undefined` if `videos.list` did not return it. */
export function assessVideo(
  video: YouTubeVideoResource | undefined,
  options: AssessOptions = {},
): VideoAssessment {
  if (!video) return { playable: false, blockers: ['not-found'], warnings: [] };

  const blockers: VideoBlocker[] = [];
  const warnings: VideoWarning[] = [];

  if (video.status?.privacyStatus === 'private') blockers.push('private');
  if (video.status?.privacyStatus === 'unlisted') warnings.push('unlisted');
  if (video.status?.embeddable !== true) blockers.push('not-embeddable');

  const live = video.snippet?.liveBroadcastContent;
  if (live === 'live' || live === 'upcoming') blockers.push('live-or-upcoming');

  const durationText = video.contentDetails?.duration;
  const seconds = durationText === undefined ? null : parseIsoDuration(durationText);
  if (seconds === null) {
    warnings.push('duration-unknown');
  } else if (options.maxDurationSeconds !== undefined && seconds > options.maxDurationSeconds) {
    blockers.push('too-long');
  }

  const restriction = video.contentDetails?.regionRestriction;
  if (restriction) {
    if (options.region) {
      const region = options.region.toUpperCase();
      const blocked =
        (restriction.allowed !== undefined && !restriction.allowed.includes(region)) ||
        (restriction.blocked !== undefined && restriction.blocked.includes(region));
      if (blocked) blockers.push('region-blocked');
    } else {
      warnings.push('region-restricted');
    }
  }

  if (video.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') {
    warnings.push('age-restricted');
  }

  return { playable: blockers.length === 0, blockers, warnings };
}
