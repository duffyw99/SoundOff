/** Shapes of the JSON the server sends and the web app reads. */
import type { JoinRequestStatus } from './joinRequest';
import type { LeagueRole, LeagueSettings } from './league';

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
