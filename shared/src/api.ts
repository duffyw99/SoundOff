/** Shapes of the JSON the server sends and the web app reads. */
import type { JoinRequestStatus } from './joinRequest';
import type { LeagueRole, LeagueSettings } from './league';
import type { RoundPhase } from './roundPhase';
import type { PlayerRoundResult, SongResult, StandingsEntry } from './scoring';
import type { Theme, ThemeSetBy } from './themes';

export interface ApiUser {
  id: string;
  displayName: string;
}

export interface MyLeague {
  id: string;
  name: string;
  role: LeagueRole;
  /** Only for admins: join requests waiting for a decision. */
  pendingRequests?: number;
}

/** My own join requests that are not (or no longer) approved. */
export interface MyRequest {
  leagueId: string;
  leagueName: string;
  /** "declined" is what a blocked person sees: it does not say they were blocked. */
  status: 'pending' | 'declined' | 'expired';
  createdAt: string;
  expiresAt: string;
}

export interface MeResponse {
  user: ApiUser;
  isOwner: boolean;
  canCreateLeagues: boolean;
  leagues: MyLeague[];
  requests: MyRequest[];
}

export interface InviteInfo {
  leagueName: string;
}

export interface JoinRequestResponse {
  status: 'pending' | 'member' | 'declined';
  leagueName: string;
  /** Present when status is "member", so the web app can open the league. */
  leagueId?: string;
  /** Present only when this call created a new account. Shown once; the web app must show it. */
  recoveryToken?: string;
}

export interface LeagueView {
  id: string;
  name: string;
  role: LeagueRole;
  createdAt: string;
  settings: LeagueSettings;
  /** True once an admin has launched the league. Some settings are locked from then on. */
  launched: boolean;
  /** Only for admins. Null when the invite link has been revoked. */
  inviteToken?: string | null;
}

export interface PendingRequestView {
  userId: string;
  displayName: string;
  createdAt: string;
  expiresAt: string;
}

export interface BlockedView {
  userId: string;
  displayName: string;
  decidedAt?: string;
}

export interface MemberView {
  userId: string;
  displayName: string;
  role: LeagueRole;
  joinedAt: string;
}

export type { JoinRequestStatus };

/** One round as a member sees it. Nothing here says who submitted what. */
export interface RoundView {
  /** 1-based round number. */
  index: number;
  phase: RoundPhase;
  submissionOpensAt: string;
  submissionClosesAt: string;
  votingClosesAt: string;
  /** Changes every time the round changes. Handy for noticing a stale screen. */
  version: number;
  /**
   * The theme, or null. Members only see a theme once its round has opened, so upcoming themes stay
   * a surprise. Admins see every theme, and a King of the Hill winner sees the one they may set.
   */
  theme: Theme | null;
  themeSetBy?: ThemeSetBy;
  /** True when the viewer may change this round's theme right now. */
  canEditTheme: boolean;
  /**
   * Present (true) only for the King of the Hill winner who earned the right to choose this
   * round's theme, even if they are also an admin. It is how the app knows to say "you won".
   */
  winnerMayEditTheme?: true;
}

export interface RoundsResponse {
  /** False until an admin launches the league; then `rounds` is empty. */
  launched: boolean;
  startsAt?: string;
  rounds: RoundView[];
}

/** A player in a round's results, with the name they had when the results were worked out. */
export type PlayerResultView = PlayerRoundResult & { displayName: string };

/**
 * A revealed round's results (FR-9.1). Songs are joined to their titles and comments through
 * the round's song list, which names the submitters once the round is revealed.
 */
export interface ResultsResponse {
  index: number;
  computedAt: string;
  songs: SongResult[];
  /** Ranked players best first, then absentees (FR-8.8). Every voter is a player. */
  players: PlayerResultView[];
  /** Everyone sharing first place. */
  leaders: string[];
  /** The one winner recorded for the round, or null when nobody scored. */
  winnerUserId: string | null;
}

export interface StandingsView extends StandingsEntry {
  displayName: string;
}

/** The league standings, built from the stored results of every revealed round. */
export interface StandingsResponse {
  roundCount: number;
  revealedRounds: number;
  /** True once the final round has been revealed (FR-8.14). */
  complete: boolean;
  entries: StandingsView[];
  /** The champion, or everyone sharing first place. Empty until the league is complete. */
  champions: string[];
  /** Each revealed round and who won it, for the archive. */
  rounds: { index: number; winnerUserId: string | null; winnerName: string | null }[];
}
