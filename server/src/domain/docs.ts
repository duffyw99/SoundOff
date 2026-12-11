import type { JoinRequestStatus, LeagueRole, LeagueSettings } from '@soundoff/shared';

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
