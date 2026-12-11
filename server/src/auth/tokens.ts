import { createHmac, randomBytes } from 'node:crypto';

/** A random token for use in links and cookies. 32 bytes is 256 bits. URL- and cookie-safe. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * The form of a token that is stored. Only this hash is kept for device and recovery tokens, so a
 * copy of the database cannot be used to sign in. The pepper is a server-side secret.
 */
export function hashToken(token: string, pepper: string): string {
  return createHmac('sha256', pepper).update(token).digest('hex');
}

/** Tokens and IDs that come from a URL or cookie must look right before they are used in a path. */
export const TOKEN_FORMAT = /^[A-Za-z0-9_-]{16,100}$/;
export const USER_ID_FORMAT = /^u_[A-Za-z0-9_-]{16,40}$/;
export const LEAGUE_ID_FORMAT = /^l_[A-Za-z0-9_-]{16,40}$/;
