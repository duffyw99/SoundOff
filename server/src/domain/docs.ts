import type {
  BallotVotes,
  RoundResults,
  JoinRequestStatus,
  LeagueRole,
  LeagueSettings,
  Theme,
  ThemeSetBy,
} from '@soundoff/shared';

// Stored document shapes. Dates are ISO 8601 strings. These are type aliases (not interfaces) so
// they can be used where the database layer expects plain data.

export type AppConfigDoc = { ownerUserId: string; createdAt: string };

export type UserDoc = { displayName: string; createdAt: string; recoveryHash?: string };

export type TokenDoc = { userId: string; createdAt: string };

export type LeagueDoc = {
  name: string;
  createdAt: string;
  createdBy: string;
  /** The current invite token, or null if the link has been revoked. */
  inviteToken: string | null;
  settings: LeagueSettings;
  /** Set once, when an admin launches the league and its rounds are created. */
  launch?: { launchedAt: string; startsAt: string; roundCount: number };
};

export type InviteDoc = { leagueId: string };

export type MemberDoc = { role: LeagueRole; displayName: string; joinedAt: string };

export type MembershipDoc = { joinedAt: string };

export type JoinRequestDoc = {
  displayName: string;
  status: JoinRequestStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  decidedBy?: string;
};

/** The requester's own copy, so they can see their status without knowing the invite link. */
export type MyRequestDoc = {
  status: JoinRequestStatus;
  createdAt: string;
  expiresAt: string;
};

/** One round of a launched league. Its phase is worked out from the three instants and the clock. */
export type RoundDoc = {
  index: number;
  submissionOpensAt: string;
  submissionClosesAt: string;
  votingClosesAt: string;
  /** Bumped on every change. */
  version: number;
  theme: Theme | null;
  themeSetBy?: ThemeSetBy;
  /** Set when the round is revealed (Milestone 4); King of the Hill reads it. */
  winnerUserId?: string;
  /** Set once this round's results have been worked out and stored (FR-9.6). */
  resultsComputedAt?: string;
  /**
   * The playlist order: song IDs, shuffled once when voting first needed it (FR-6.8). It lists
   * songs by ID only and says nothing about who submitted them.
   */
  playlistOrder?: string[];
};

/** One song a player submitted for a round. */
export type SubmissionDoc = {
  id: string;
  userId: string;
  provider: 'youtube';
  trackId: string;
  url: string;
  title: string;
  artist: string;
  channelTitle: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
};

/** All of one player's songs for one round, in one document so the song limit is checked in one read. */
export type EntryDoc = { submissions: SubmissionDoc[] };

/**
 * Who holds a video, a normalized title or a normalized artist in a round. These small documents
 * let a transaction check for duplicates by reading a few known documents, because a transaction
 * cannot search a collection. Two players claiming the same video at once collide on the same
 * document, so only one succeeds.
 */
export type ClaimDoc = { holders: { submissionId: string; userId: string }[] };

/** One member's ballot for one round, at `ballots/{userId}`. Only its owner ever reads it (FR-7.12). */
export type BallotDoc = {
  status: 'draft' | 'final';
  votes: BallotVotes;
  updatedAt: string;
  finalizedAt: string | null;
};

/**
 * A revealed round's results, derived from the songs and final ballots and rebuilt by the admin
 * recompute (FR-9.6, FR-9.7). `names` keeps each player's name from when they were worked out, so
 * someone who has since left is still named (FR-9.9).
 */
export type ResultsDoc = {
  computedAt: string;
  names: Record<string, string>;
  results: RoundResults;
};
