/** Join requests: a person asks to join a league, and a league admin approves or blocks them. */

export type JoinRequestStatus = 'pending' | 'approved' | 'blocked';

/** A pending request expires this many days after it was made (FR-1.9). */
export const JOIN_REQUEST_TTL_DAYS = 30;
export const JOIN_REQUEST_TTL_MS = JOIN_REQUEST_TTL_DAYS * 24 * 60 * 60 * 1000;

export function joinRequestExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + JOIN_REQUEST_TTL_MS);
}

export interface ExpirableRequest {
  status: JoinRequestStatus;
  /** ISO 8601 timestamp. */
  expiresAt: string;
}

/**
 * Only a pending request can expire. Approved and blocked decisions are permanent until an admin
 * changes them. A request is expired from the instant its expiry time is reached.
 */
export function isJoinRequestExpired(request: ExpirableRequest, now: Date): boolean {
  return request.status === 'pending' && now.getTime() >= Date.parse(request.expiresAt);
}
