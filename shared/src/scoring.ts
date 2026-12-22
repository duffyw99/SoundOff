/**
 * Pure game-scoring helpers shared by the server and the web client.
 * See docs/requirements.md, Section 7 (Scoring Reference).
 */

import type { BallotEntry, BallotSettings, BallotVotes } from './ballot';
import { hashString } from './hash';

/**
 * Per-song point cap for one voter (FR-7.3).
 *
 * effectiveCap = max(adminCap, ceil(pool / votableSongs))
 *
 * `votableSongs` is the number of songs this voter is allowed to score,
 * which excludes their own submissions.
 */
export function effectiveCap(adminCap: number, pool: number, votableSongs: number): number {
  if (!Number.isInteger(votableSongs) || votableSongs < 1) {
    throw new RangeError('votableSongs must be a positive integer');
  }
  if (!Number.isInteger(adminCap) || adminCap < 0) {
    throw new RangeError('adminCap must be a non-negative integer');
  }
  if (!Number.isInteger(pool) || pool < 0) {
    throw new RangeError('pool must be a non-negative integer');
  }
  return Math.max(adminCap, Math.ceil(pool / votableSongs));
}

/** A song's round score: upvotes minus downvotes, floored at zero (FR-8.1). */
export function songNetScore(upvotes: number, downvotes: number): number {
  return Math.max(0, upvotes - downvotes);
}

// ---------------------------------------------------------------------------------- results

/**
 * Round results and league standings (FR-8.1 to FR-8.8). Everything here is a pure function of the
 * songs, the final ballots and the league's settings, so results can be rebuilt from raw votes at
 * any time (the admin recompute tool of Milestone 4).
 */

/** A song in the round and the person who submitted it. */
export interface ScoredSong {
  id: string;
  userId: string;
  /** When the song was submitted, as an ISO time. The last tiebreaker: earliest wins. */
  submittedAt: string;
}

/** One person's final ballot. Songs with no points and no comment are not in `votes`. */
export interface ScoredBallot {
  userId: string;
  votes: BallotVotes;
}

/** What one voter gave one song. */
export interface SongAward {
  voterId: string;
  up: number;
  down: number;
  comment: string | null;
}

export interface SongResult {
  songId: string;
  userId: string;
  /** Up points received, before downvotes are taken off. */
  up: number;
  down: number;
  /** `max(0, up − down)` (FR-8.1). */
  score: number;
  /** The most the song could have scored: every other voter's cap (FR-8.3). */
  maxScore: number;
  /** `score / maxScore`, from 0 to 1. Zero when nothing could have been scored. */
  fraction: number;
  /** Every voter who gave this song points or a comment, in voter-ID order. */
  awards: SongAward[];
}

export interface PlayerRoundResult {
  userId: string;
  /** The sum of their songs' scores (FR-8.2). Absentees still have one to see. */
  score: number;
  maxScore: number;
  fraction: number;
  /**
   * Tiebreakers (FR-8.5), in order: most different people who gave up points, fewest down
   * points, down points from the fewest people, earliest submission.
   */
  voterIds: string[];
  downReceived: number;
  downVoterIds: string[];
  /** The earliest time one of their songs was submitted. */
  firstSubmittedAt: string;
  /** Submitted a song but cast no ballot (FR-8.8). */
  absent: boolean;
  /** Shared ranks run 1, 1, 3. Null for an absentee. */
  rank: number | null;
}

export interface RoundResults {
  songs: SongResult[];
  /** Everyone who submitted: ranked players best first, then absentees. */
  players: PlayerRoundResult[];
  /** Everyone sharing first place (FR-8.6). Empty when nobody scored. */
  leaders: string[];
  /** The one winner recorded for King of the Hill, or null when nobody scored. */
  winnerUserId: string | null;
}

const none: BallotEntry = { up: 0, down: 0, comment: null };

/** The tiebreak fields, in the order they are applied (FR-8.5). */
interface TieStats {
  /** Counted in at least one round. Someone absent from every round is listed after everyone else. */
  played: boolean;
  score: number;
  voterCount: number;
  downReceived: number;
  downVoterCount: number;
  firstSubmittedAt: string;
}

/** Orders by score, then the tiebreakers, best first; zero when level. */
function compareStats(a: TieStats, b: TieStats): number {
  return (
    Number(b.played) - Number(a.played) ||
    b.score - a.score ||
    b.voterCount - a.voterCount ||
    a.downReceived - b.downReceived ||
    a.downVoterCount - b.downVoterCount ||
    (a.firstSubmittedAt < b.firstSubmittedAt ? -1 : a.firstSubmittedAt > b.firstSubmittedAt ? 1 : 0)
  );
}

/** Competition ranking: players level on every tiebreaker share a rank, and the next skips. */
function rankAll<T>(items: T[], compare: (a: T, b: T) => number): (number | null)[] {
  const ranks: number[] = [];
  items.forEach((item, i) => {
    const prev = items[i - 1];
    ranks.push(
      i > 0 && prev !== undefined && compare(prev, item) === 0 ? (ranks[i - 1] ?? 1) : i + 1,
    );
  });
  return ranks;
}

/**
 * Picks the one winner among players tied on everything. The pick is fixed by the seed, so it is
 * the same every time the results are rebuilt, and no player is favoured by position.
 */
export function pickWinner(tied: readonly string[], seed: string): string | null {
  let best: string | null = null;
  let bestKey = '';
  for (const id of tied) {
    const key = hashString(`${seed}:${id}`).toString(16).padStart(8, '0') + id;
    if (best === null || key < bestKey) {
      best = id;
      bestKey = key;
    }
  }
  return best;
}

/**
 * Scores one round from its songs and the final ballots (FR-8.1 to FR-8.8).
 *
 * - A song's score is up points minus down points, never below zero.
 * - A song's maximum is the sum, over every other person who submitted, of the most that person
 *   could give one song; that depends on how many songs they could score (FR-7.3).
 * - Someone who submitted a song but has no ballot with any points or comments is absent: they
 *   keep their score but have no rank and cannot win. Someone with nothing to score is not absent.
 * - `seed` fixes the pick when first place is shared, so King of the Hill gets one winner.
 */
export function scoreRound(
  songs: readonly ScoredSong[],
  ballots: readonly ScoredBallot[],
  settings: BallotSettings,
  seed: string,
): RoundResults {
  const ballotOf = new Map(ballots.map((b) => [b.userId, b]));
  const ownCount = new Map<string, number>();
  for (const s of songs) ownCount.set(s.userId, (ownCount.get(s.userId) ?? 0) + 1);
  const submitters = [...ownCount.keys()].sort();

  const capOf = (voterId: string): number => {
    const votable = songs.length - (ownCount.get(voterId) ?? 0);
    return votable < 1 ? 0 : effectiveCap(settings.perSongCap, settings.upvotePool, votable);
  };

  const songResults: SongResult[] = songs.map((song) => {
    let up = 0;
    let down = 0;
    const awards: SongAward[] = [];
    for (const voterId of submitters) {
      if (voterId === song.userId) continue;
      const entry = ballotOf.get(voterId)?.votes[song.id] ?? none;
      if (entry.up === 0 && entry.down === 0 && entry.comment === null) continue;
      up += entry.up;
      down += entry.down;
      awards.push({ voterId, up: entry.up, down: entry.down, comment: entry.comment });
    }
    const maxScore = submitters.reduce((sum, v) => (v === song.userId ? sum : sum + capOf(v)), 0);
    const score = songNetScore(up, down);
    return {
      songId: song.id,
      userId: song.userId,
      up,
      down,
      score,
      maxScore,
      fraction: maxScore > 0 ? score / maxScore : 0,
      awards,
    };
  });

  const players = submitters.map((userId) => {
    const mine = songResults.filter((s) => s.userId === userId);
    const voters = new Set<string>();
    const downVoters = new Set<string>();
    for (const s of mine) {
      for (const a of s.awards) {
        if (a.up > 0) voters.add(a.voterId);
        if (a.down > 0) downVoters.add(a.voterId);
      }
    }
    const votable = songs.length - (ownCount.get(userId) ?? 0);
    const ballot = ballotOf.get(userId);
    const absent = votable >= 1 && (!ballot || Object.keys(ballot.votes).length === 0);
    const score = mine.reduce((n, s) => n + s.score, 0);
    const maxScore = mine.reduce((n, s) => n + s.maxScore, 0);
    const times = songs.filter((s) => s.userId === userId).map((s) => s.submittedAt);
    return {
      userId,
      score,
      maxScore,
      fraction: maxScore > 0 ? score / maxScore : 0,
      voterIds: [...voters].sort(),
      downReceived: mine.reduce((n, s) => n + s.down, 0),
      downVoterIds: [...downVoters].sort(),
      firstSubmittedAt: times.reduce((a, b) => (b < a ? b : a)),
      absent,
      rank: null as number | null,
    };
  });

  const stats = (p: (typeof players)[number]): TieStats => ({
    played: true,
    score: p.score,
    voterCount: p.voterIds.length,
    downReceived: p.downReceived,
    downVoterCount: p.downVoterIds.length,
    firstSubmittedAt: p.firstSubmittedAt,
  });
  const ranked = players
    .filter((p) => !p.absent)
    .sort((a, b) => compareStats(stats(a), stats(b)) || (a.userId < b.userId ? -1 : 1));
  const ranks = rankAll(ranked, (a, b) => compareStats(stats(a), stats(b)));
  ranked.forEach((p, i) => {
    p.rank = ranks[i] ?? null;
  });
  const absent = players.filter((p) => p.absent);

  const leaders = ranked.filter((p) => p.rank === 1 && p.score > 0).map((p) => p.userId);
  return {
    songs: songResults,
    players: [...ranked, ...absent],
    leaders,
    winnerUserId: pickWinner(leaders, seed),
  };
}

// -------------------------------------------------------------------------------- standings

/** What one player took from one finished round into the league standings. */
export interface RoundOutcome {
  userId: string;
  score: number;
  maxScore: number;
  voterIds: readonly string[];
  downReceived: number;
  downVoterIds: readonly string[];
  absent: boolean;
}

export interface StandingsEntry {
  userId: string;
  rank: number;
  /** Cumulative net points (FR-8.4). */
  score: number;
  maxScore: number;
  fraction: number;
  /** Different people who ever gave this player up points. */
  voterCount: number;
  downReceived: number;
  /** Different people who ever gave this player down points. */
  downVoterCount: number;
  /** Rounds that counted for them, and rounds they were absent from. */
  rounds: number;
  absences: number;
}

/**
 * The league leaderboard from every revealed round (FR-8.4, FR-8.5, FR-8.8). A round someone was
 * absent from adds nothing for them, neither points nor possible points, so it neither helps nor
 * drags their percentage. Ties are broken by the same rules as a round, taken over the whole
 * league, except the last: there is no league-wide "earliest submission", so players still level
 * share a rank.
 */
export function buildStandings(rounds: readonly (readonly RoundOutcome[])[]): StandingsEntry[] {
  interface Total {
    entry: Pick<
      StandingsEntry,
      'userId' | 'score' | 'maxScore' | 'downReceived' | 'rounds' | 'absences'
    >;
    voters: Set<string>;
    downVoters: Set<string>;
  }
  const totals = new Map<string, Total>();
  for (const round of rounds) {
    for (const o of round) {
      let t = totals.get(o.userId);
      if (!t) {
        t = {
          entry: {
            userId: o.userId,
            score: 0,
            maxScore: 0,
            downReceived: 0,
            rounds: 0,
            absences: 0,
          },
          voters: new Set(),
          downVoters: new Set(),
        };
        totals.set(o.userId, t);
      }
      if (o.absent) {
        t.entry.absences += 1;
        continue;
      }
      t.entry.rounds += 1;
      t.entry.score += o.score;
      t.entry.maxScore += o.maxScore;
      t.entry.downReceived += o.downReceived;
      for (const v of o.voterIds) t.voters.add(v);
      for (const v of o.downVoterIds) t.downVoters.add(v);
    }
  }
  const stats = (r: StandingsEntryDraft): TieStats => ({
    played: r.rounds > 0,
    score: r.score,
    voterCount: r.voterCount,
    downReceived: r.downReceived,
    downVoterCount: r.downVoterCount,
    firstSubmittedAt: '',
  });
  type StandingsEntryDraft = Omit<StandingsEntry, 'rank'>;
  const rows: StandingsEntryDraft[] = [...totals.values()]
    .map(({ entry, voters, downVoters }) => ({
      ...entry,
      voterCount: voters.size,
      downVoterCount: downVoters.size,
      fraction: entry.maxScore > 0 ? entry.score / entry.maxScore : 0,
    }))
    .sort((a, b) => compareStats(stats(a), stats(b)) || (a.userId < b.userId ? -1 : 1));
  const ranks = rankAll(rows, (a, b) => compareStats(stats(a), stats(b)));
  return rows.map((r, i) => ({ ...r, rank: ranks[i] ?? i + 1 }));
}

/**
 * The league champion once the final round has been revealed (FR-8.7): whoever is first, or
 * everyone sharing first when they are level on every tiebreaker. Nobody when nobody scored.
 */
export function leagueChampions(standings: readonly StandingsEntry[]): string[] {
  return standings.filter((s) => s.rank === 1 && s.score > 0).map((s) => s.userId);
}
