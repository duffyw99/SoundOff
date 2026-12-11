import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Ctx } from '../domain/context';
import { DomainError } from '../domain/errors';
import { resolveDevice, type SignedInUser } from '../domain/users';

export const DEVICE_COOKIE = 'soundoff_device';

/** Browsers cap cookie lifetimes at about 400 days. */
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in person, set by `requireUser`. */
    user: SignedInUser | null;
  }
}

export function setDeviceCookie(reply: FastifyReply, deviceToken: string, secure: boolean): void {
  reply.setCookie(DEVICE_COOKIE, deviceToken, {
    httpOnly: true, // not readable by scripts on the page
    secure,
    sameSite: 'lax', // not sent on cross-site POSTs
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export function clearDeviceCookie(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(DEVICE_COOKIE, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
}

/** The signed-in person for this request, or null (also for an unknown or stale cookie). */
export async function currentUser(ctx: Ctx, request: FastifyRequest): Promise<SignedInUser | null> {
  const user = await resolveDevice(ctx, request.cookies[DEVICE_COOKIE]);
  return user ?? null;
}

/** For routes that need someone signed in. Sets `request.user`. */
export function requireUser(ctx: Ctx) {
  return async (request: FastifyRequest): Promise<void> => {
    const user = await currentUser(ctx, request);
    if (!user) throw new DomainError('unauthorized', 'Please sign in.');
    request.user = user;
  };
}

/**
 * Cross-site request forgery defence, on top of the SameSite cookie: a browser always says which
 * site a state-changing request came from, and it must be this one.
 */
export function sameOriginOnly(request: FastifyRequest): void {
  const method = request.method;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const origin = request.headers.origin;
  if (origin === undefined) return; // non-browser clients, and some same-site browser requests
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    throw new DomainError('forbidden', 'Request not allowed.');
  }
  if (host !== request.headers.host) throw new DomainError('forbidden', 'Request not allowed.');
}
