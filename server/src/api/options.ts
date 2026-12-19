import type { Ctx } from '../domain/context';
import type { LeagueCreationPolicy } from '../domain/me';

export interface RateLimits {
  /** Maximum requests per minute from one address, for each kind of public endpoint. */
  setup: number;
  invite: number;
  join: number;
  recover: number;
  /** Song submissions and changes per minute from one signed-in device. Optional. */
  submit?: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  setup: 5,
  invite: 30,
  join: 10,
  recover: 10,
  submit: 20,
};

export interface ApiOptions {
  ctx: Ctx;
  /** Who may create leagues: just the app owner (default), or any approved member. */
  leagueCreation: LeagueCreationPolicy;
  /** The one-time secret that creates the app owner. When unset, /api/setup does not exist. */
  ownerSetupToken?: string | undefined;
  /** Marks the sign-in cookie "Secure" (HTTPS only). On in production. */
  secureCookies: boolean;
  rateLimits?: RateLimits;
}
