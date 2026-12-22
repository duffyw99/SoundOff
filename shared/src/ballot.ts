/**
 * The rules of a ballot (Section 7 of docs/requirements.md), as pure functions. The server uses
 * them to accept or refuse a ballot, and the web app uses the same ones to guide the voter, so a
 * ballot the screen accepts is one the server accepts.
 */
import { effectiveCap } from './scoring';
import { cleanComment } from './submissions';
import { hashString } from './hash';
import type { RoundPhase } from './roundPhase';

// ------------------------------------------------------------------------------------ order

/** A small, fast, seedable random number generator (mulberry32). Not for secrets. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Shuffles `ids` the same way every time for the same set of IDs and seed, whatever order they
 * are given in. The input is sorted first so nothing about how the songs were stored or when they
 * were submitted can show through.
 */
export function seededOrder(ids: readonly string[], seed: string): string[] {
  const out = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const next = random(hashString(seed));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as string, out[i] as string];
  }
  return out;
}

// ---------------------------------------------------------------------------------- limits

export interface BallotSettings {
  upvotePool: number;
  perSongCap: number;
  downvotesEnabled: boolean;
  downvotePool: number;
}

/** What one voter may spend (FR-7.1, FR-7.3, FR-7.13). */
export interface VoterLimits {
  /** How many songs this voter may score: every song that is not theirs. */
  votable: number;
  upPool: number;
  downPool: number;
  /** The most up points one song may get from this voter, after the automatic raise. */
  upCap: number;
  /** The most down points one song may get; zero when downvotes are off. */
  downCap: number;
}

/**
 * What one voter may give: the pools, and the most one song can take after the automatic raise
 * (FR-7.3, FR-7.13). The caps are the league's own: they are never raised to make it possible to
 * spend everything (FR-7.15).
 */
export function voterLimits(settings: BallotSettings, votable: number): VoterLimits {
  const downPool = settings.downvotesEnabled ? settings.downvotePool : 0;
  const upPool = settings.upvotePool;
  if (votable < 1) return { votable: 0, upPool, downPool, upCap: 0, downCap: 0 };
  return {
    votable,
    upPool,
    downPool,
    upCap: effectiveCap(settings.perSongCap, upPool, votable),
    downCap: downPool > 0 ? effectiveCap(settings.perSongCap, downPool, votable) : 0,
  };
}

/**
 * Where a ballot stands: what is spent, what is left, and whether any song could still take more
 * points. A song takes up points or down points, never both, and no more than its cap, so with few
 * songs a voter can reach a point where every song is full for one reason or another and some
 * points simply cannot be given. That counts as finished (FR-7.15).
 */
export function ballotProgress(
  votes: BallotVotes,
  songs: readonly BallotSong[],
  limits: VoterLimits,
): {
  spentUp: number;
  spentDown: number;
  unspentUp: number;
  unspentDown: number;
  canGiveMore: boolean;
} {
  let spentUp = 0;
  let spentDown = 0;
  for (const v of Object.values(votes)) {
    spentUp += v.up;
    spentDown += v.down;
  }
  const upLeft = limits.upPool - spentUp;
  const downLeft = limits.downPool - spentDown;
  let canGiveMore = false;
  for (const song of songs) {
    if (song.mine) continue; // not theirs to score
    const entry = votes[song.id] ?? { up: 0, down: 0, comment: null };
    const roomUp = entry.down === 0 && entry.up < limits.upCap && upLeft > 0;
    const roomDown =
      limits.downPool > 0 && entry.up === 0 && entry.down < limits.downCap && downLeft > 0;
    if (roomUp || roomDown) {
      canGiveMore = true;
      break;
    }
  }
  return {
    spentUp,
    spentDown,
    unspentUp: Math.max(0, upLeft),
    unspentDown: Math.max(0, downLeft),
    canGiveMore,
  };
}

// ----------------------------------------------------------------------------------- check

export interface BallotEntry {
  up: number;
  down: number;
  comment: string | null;
}
/** Points and comments by song ID. Songs with nothing to say are left out. */
export type BallotVotes = Record<string, BallotEntry>;

export interface BallotSong {
  id: string;
  /** True for the voter's own songs, which they may not score. */
  mine: boolean;
}

export type BallotProblemCode =
  | 'shape'
  | 'unknown-song'
  | 'own-song'
  | 'not-whole'
  | 'both-directions'
  | 'over-cap'
  | 'downvotes-off'
  | 'over-pool'
  | 'unspent'
  | 'comment';

export interface BallotProblem {
  code: BallotProblemCode;
  message: string;
  songId?: string;
}

export type BallotCheck =
  | {
      ok: true;
      votes: BallotVotes;
      limits: VoterLimits;
      spentUp: number;
      spentDown: number;
      unspentUp: number;
      unspentDown: number;
    }
  | { ok: false; problems: BallotProblem[] };

/** Past this many, more problems add nothing: the voter has to look at the ballot again. */
const MAX_PROBLEMS = 25;

const isWhole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** A draft may be saved with points unspent. A final ballot may not (FR-7.5, FR-7.15). */
export type BallotMode = 'draft' | 'final';

/**
 * Checks a ballot against the songs in the round and the league's settings, and reports every
 * problem. In `draft` mode unspent points are returned for the screen to show, not refused; in
 * `final` mode every required point must be spent. `input` is the votes object:
 * `{ [songId]: { up?, down?, comment? } }`.
 */
export function checkBallot(
  input: unknown,
  songs: readonly BallotSong[],
  settings: BallotSettings,
  mode: BallotMode,
): BallotCheck {
  const problems: BallotProblem[] = [];
  const add = (problem: BallotProblem) => {
    if (problems.length < MAX_PROBLEMS) problems.push(problem);
  };

  const limits = voterLimits(settings, songs.filter((s) => !s.mine).length);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {
      ok: false,
      problems: [{ code: 'shape', message: 'The ballot must be a set of votes.' }],
    };
  }

  const byId = new Map(songs.map((s) => [s.id, s]));
  const votes: BallotVotes = {};
  let spentUp = 0;
  let spentDown = 0;

  for (const [songId, raw] of Object.entries(input as Record<string, unknown>)) {
    const song = byId.get(songId);
    if (!song) {
      add({ code: 'unknown-song', songId, message: 'That song is not in this round.' });
      continue;
    }
    if (song.mine) {
      add({
        code: 'own-song',
        songId,
        message: 'You cannot give points or comments to your own song.',
      });
      continue;
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      add({ code: 'shape', songId, message: 'Each song needs points and an optional comment.' });
      continue;
    }
    const entry = raw as Record<string, unknown>;
    const up = entry.up === undefined ? 0 : entry.up;
    const down = entry.down === undefined ? 0 : entry.down;
    if (!isWhole(up) || !isWhole(down)) {
      add({ code: 'not-whole', songId, message: 'Points must be whole numbers, zero or more.' });
      continue;
    }
    if (up > 0 && down > 0) {
      add({
        code: 'both-directions',
        songId,
        message: 'A song can get up points or down points, not both.',
      });
    }
    if (up > limits.upCap) {
      add({
        code: 'over-cap',
        songId,
        message: `One song can get at most ${limits.upCap} up points.`,
      });
    }
    if (down > 0 && limits.downPool === 0) {
      add({ code: 'downvotes-off', songId, message: 'This league does not use down points.' });
    } else if (down > limits.downCap) {
      add({
        code: 'over-cap',
        songId,
        message: `One song can get at most ${limits.downCap} down points.`,
      });
    }
    const comment = cleanComment(entry.comment);
    if (!comment.ok) add({ code: 'comment', songId, message: comment.message });

    spentUp += up;
    spentDown += down;
    if (comment.ok && (up > 0 || down > 0 || comment.value !== null)) {
      votes[songId] = { up, down, comment: comment.value };
    }
  }

  if (spentUp > limits.upPool) {
    add({
      code: 'over-pool',
      message: `You can give ${limits.upPool} up points in all, and this uses ${spentUp}.`,
    });
  }
  if (limits.downPool > 0 && spentDown > limits.downPool) {
    add({
      code: 'over-pool',
      message: `You can give ${limits.downPool} down points in all, and this uses ${spentDown}.`,
    });
  }

  if (mode === 'final' && problems.length === 0) {
    const progress = ballotProgress(votes, songs, limits);
    if (progress.canGiveMore) {
      const parts = [
        progress.unspentUp > 0
          ? `${progress.unspentUp} up ${progress.unspentUp === 1 ? 'point' : 'points'}`
          : '',
        progress.unspentDown > 0
          ? `${progress.unspentDown} down ${progress.unspentDown === 1 ? 'point' : 'points'}`
          : '',
      ].filter(Boolean);
      add({
        code: 'unspent',
        message: `Spend every point before submitting: ${parts.join(' and ')} left.`,
      });
    }
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    votes,
    limits,
    spentUp,
    spentDown,
    unspentUp: limits.upPool - spentUp,
    unspentDown: limits.downPool - spentDown,
  };
}

// ---------------------------------------------------------------------------- API shapes

/** One song in the playlist. It never says who submitted it. `mine` marks the viewer's own. */
export interface PlaylistTrack {
  id: string;
  trackId: string;
  url: string;
  title: string;
  artist: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  mine: boolean;
}

export interface PlaylistResponse {
  phase: RoundPhase;
  /** The same order for everyone, fixed when voting first opened (FR-6.8). */
  tracks: PlaylistTrack[];
}

export interface BallotView {
  status: 'draft' | 'final';
  votes: BallotVotes;
  updatedAt: string;
  /** Set once the ballot is final. A final ballot is locked (FR-7.16). */
  finalizedAt: string | null;
}

/** The caller's own ballot and what they may do with it. Never anyone else's (FR-7.12). */
export interface BallotResponse {
  phase: RoundPhase;
  canVote: boolean;
  /** Why not, when `canVote` is false. */
  reason: string | null;
  /** Null until voting has opened. */
  limits: VoterLimits | null;
  ballot: BallotView | null;
}

export interface SaveBallotResponse {
  ballot: BallotView;
  unspentUp: number;
  unspentDown: number;
  /** True when this was the last ballot needed and voting has ended early (FR-3.12). */
  votingClosed?: true;
}
