import { OAuth2Client } from 'google-auth-library';

export interface TickAuthSettings {
  /** Skip authentication entirely. Only ever allowed when NODE_ENV=development. */
  bypass: boolean;
  /** The audience the scheduler's token is issued for (the service URL). */
  audience?: string | undefined;
  /** Email of the service account the scheduler runs as. */
  callerEmail?: string | undefined;
}

/**
 * Reads the tick settings from the environment. Fails loudly (so the server will not start) if
 * the unauthenticated bypass is switched on anywhere but a development environment.
 */
export function loadTickAuthSettings(env: Record<string, string | undefined>): TickAuthSettings {
  const bypass = env.ALLOW_UNAUTHENTICATED_TICK === 'true';
  if (bypass && env.NODE_ENV !== 'development') {
    throw new Error(
      'ALLOW_UNAUTHENTICATED_TICK=true is only allowed when NODE_ENV=development. Refusing to start.',
    );
  }
  const clean = (value: string | undefined) => value?.trim() || undefined;
  return {
    bypass,
    audience: clean(env.INTERNAL_TICK_AUDIENCE),
    callerEmail: clean(env.INTERNAL_TICK_CALLER),
  };
}

export interface VerifiedCaller {
  email?: string | undefined;
  emailVerified?: boolean | undefined;
}

/** Verifies a Google-signed ID token and returns who it says the caller is. Throws if invalid. */
export type TokenVerifier = (idToken: string) => Promise<VerifiedCaller>;

/**
 * Builds a verifier backed by google-auth-library. It checks the token's signature against
 * Google's published keys, the issuer, that it has not expired, and that it was issued for
 * `audience`. A custom client can be passed in tests.
 */
export function createGoogleVerifier(
  audience: string,
  client: OAuth2Client = new OAuth2Client(),
): TokenVerifier {
  return async (idToken) => {
    const ticket = await client.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    return { email: payload?.email, emailVerified: payload?.email_verified };
  };
}

export type TickAuthResult = { ok: true } | { ok: false; status: 401 | 403 | 503; reason: string };

export type TickAuthorizer = (authorizationHeader: string | undefined) => Promise<TickAuthResult>;

/**
 * Decides whether a request to /internal/tick may proceed.
 *  - 503: the endpoint is not configured (it fails closed rather than open)
 *  - 401: no usable token, or the token did not verify
 *  - 403: a genuine Google token, but not from the expected service account
 */
export function createTickAuthorizer(
  settings: TickAuthSettings,
  verifier?: TokenVerifier,
): TickAuthorizer {
  return async (authorizationHeader) => {
    if (settings.bypass) return { ok: true };

    if (!settings.audience || !settings.callerEmail || !verifier) {
      return { ok: false, status: 503, reason: 'tick endpoint is not configured' };
    }

    const token = /^Bearer\s+(\S+)$/i.exec(authorizationHeader ?? '')?.[1];
    if (!token) return { ok: false, status: 401, reason: 'missing bearer token' };

    let caller: VerifiedCaller;
    try {
      caller = await verifier(token);
    } catch {
      return { ok: false, status: 401, reason: 'token did not verify' };
    }

    if (!caller.email || caller.emailVerified !== true) {
      return { ok: false, status: 403, reason: 'token has no verified email' };
    }
    if (caller.email.toLowerCase() !== settings.callerEmail.toLowerCase()) {
      return { ok: false, status: 403, reason: `unexpected caller ${caller.email}` };
    }
    return { ok: true };
  };
}
