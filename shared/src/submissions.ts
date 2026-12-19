import type { TrackInfo, TrackWarning } from './music';
import type { RoundPhase } from './roundPhase';

/** Submissions (FR-5): shapes shared by the server and the web app, plus text clean-up. */

export const COMMENT_MAX_LENGTH = 280;
export const ARTIST_MAX_LENGTH = 100;

/** The format of a submission ID, so a malformed one is "not found" without touching the database. */
export const SUBMISSION_ID_FORMAT = /^s_[A-Za-z0-9_-]{16,40}$/;

export type SubmissionWarningCode = TrackWarning | 'same-title' | 'same-artist';

/** Something the player should know about a song, but that does not stop them using it. */
export interface SubmissionWarning {
  code: SubmissionWarningCode;
  message: string;
}

/** A player's own submission. Other players' submissions are never returned before the reveal. */
export interface SubmissionView {
  id: string;
  trackId: string;
  url: string;
  title: string;
  artist: string;
  channelTitle: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  /** Null when the player left no comment. */
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A song as another player may see it. It never says who submitted it before the reveal:
 * `submitter` is present only once the round is revealed. `mine` is true for the viewer's own songs.
 */
export interface SongView {
  id: string;
  trackId: string;
  url: string;
  title: string;
  artist: string;
  channelTitle: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  /** Null when there is no comment, or when the league hides comments from other players until the reveal. */
  comment: string | null;
  mine: boolean;
  submitter?: { id: string; displayName: string };
}

export interface RoundSongsResponse {
  phase: RoundPhase;
  songs: SongView[];
}

export interface SubmitResponse {
  submission: SubmissionView;
  warnings: SubmissionWarning[];
}

/** What a pasted link turns out to be, shown before the player commits to it. */
export interface PreviewResponse {
  track: {
    trackId: string;
    url: string;
    title: string;
    /** The suggested artist, cleaned from the channel name. */
    artist: string;
    channelTitle: string;
    durationSeconds: number | null;
    thumbnailUrl: string;
  };
  warnings: SubmissionWarning[];
}

export interface MySubmissionsResponse {
  /** How many songs this player may submit in the round. */
  limit: number;
  submissions: SubmissionView[];
}

export type { TrackInfo };

/**
 * Reduces a title or artist to the letters and numbers that matter, so "Don't Stop (Official
 * Video)" and "dont stop" compare equal. Brackets and their contents, accents, punctuation, case
 * and a trailing " - Official Video" style label are ignored. Letters of any alphabet are kept.
 * Returns "" when nothing is left.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(
      /\s[-–—|:]\s*(official|lyrics?|audio|video|visuali[sz]er|hd|4k|remaster(ed)?)\b.*$/u,
      ' ',
    )
    .replace(/['’‘`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Like `normalizeForMatch`, and also ignores a leading "the", so "The Band" matches "Band". */
export function normalizeArtist(artist: string): string {
  return normalizeForMatch(artist).replace(/^the /, '');
}

/** Control characters (other than a plain new line) are dropped, and the ends are trimmed. */
function tidy(text: string): string {
  // eslint-disable-next-line no-control-regex -- the point is to remove them
  return text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
}

export type CleanResult = { ok: true; value: string | null } | { ok: false; message: string };

/** A comment is optional. Missing, empty or blank all mean "no comment". */
export function cleanComment(input: unknown): CleanResult {
  if (input === undefined || input === null) return { ok: true, value: null };
  if (typeof input !== 'string') return { ok: false, message: 'The comment must be text.' };
  const value = tidy(input);
  if ([...value].length > COMMENT_MAX_LENGTH) {
    return { ok: false, message: `Comments can be up to ${COMMENT_MAX_LENGTH} characters.` };
  }
  return { ok: true, value: value === '' ? null : value };
}

/** The artist is optional here (the suggestion is used when it is missing), but never blank. */
export function cleanArtist(input: unknown): CleanResult {
  if (input === undefined || input === null) return { ok: true, value: null };
  if (typeof input !== 'string') return { ok: false, message: 'The artist must be text.' };
  const value = tidy(input).replace(/\s+/g, ' ');
  if (value === '') return { ok: false, message: 'The artist cannot be blank.' };
  if ([...value].length > ARTIST_MAX_LENGTH) {
    return { ok: false, message: `The artist can be up to ${ARTIST_MAX_LENGTH} characters.` };
  }
  return { ok: true, value };
}
