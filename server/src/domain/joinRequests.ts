import {
  isJoinRequestExpired,
  joinRequestExpiresAt,
  normalizeDisplayName,
  type BlockedView,
  type JoinRequestResponse,
  type PendingRequestView,
} from '@soundoff/shared';
import { TOKEN_FORMAT } from '../auth/tokens';
import { assertLeagueId, assertUserId, requireAdmin } from './access';
import type { Ctx } from './context';
import type {
  InviteDoc,
  JoinRequestDoc,
  LeagueDoc,
  MemberDoc,
  MembershipDoc,
  MyRequestDoc,
  UserDoc,
} from './docs';
import { DomainError } from './errors';
import { paths } from './paths';
import { prepareAccount } from './users';

export function cleanDisplayName(input: unknown): string {
  if (typeof input !== 'string') throw new DomainError('invalid', 'Please enter your name.');
  const result = normalizeDisplayName(input);
  if (result.ok) return result.value;
  const messages = {
    empty: 'Please enter your name.',
    'too-long': 'That name is too long.',
    'invalid-characters': 'That name has characters that are not allowed.',
  } as const;
  throw new DomainError('invalid', messages[result.reason]);
}

export interface JoinOutcome extends JoinRequestResponse {
  /** Present only when a new account was created, so the route can set the sign-in cookie. */
  newAccount?: { userId: string; deviceToken: string };
}

/**
 * Handles someone using an invite link. This never grants access: it records a pending request.
 *  - A new browser gets a new account, so it can come back and see the request's status.
 *  - An existing member is told they are already in.
 *  - A pending request is not duplicated. A blocked person is told, neutrally, they were declined.
 *  - An expired request is replaced by a fresh one.
 */
export async function requestToJoin(
  ctx: Ctx,
  input: { inviteToken: string; displayName: unknown; userId?: string | undefined },
): Promise<JoinOutcome> {
  const invalidInvite = new DomainError('not-found', 'This invite link is not valid.');
  if (!TOKEN_FORMAT.test(input.inviteToken)) throw invalidInvite;
  // Someone already signed in keeps the name they have: they are not asked for one again, so one
  // person can belong to several leagues with the same account. A new browser must give a name.
  let displayName: string;
  if (input.userId) {
    const user = await ctx.db.get<UserDoc>(paths.user(input.userId));
    if (!user) throw new DomainError('unauthorized', 'Not signed in.');
    displayName = user.displayName;
  } else {
    displayName = cleanDisplayName(input.displayName);
  }

  const now = ctx.now();
  const account = input.userId ? undefined : prepareAccount(ctx, displayName);
  const userId = input.userId ?? account?.userId;
  if (!userId) throw new DomainError('unauthorized', 'Not signed in.');

  return ctx.db.transact(async (tx): Promise<JoinOutcome> => {
    const invite = await tx.get<InviteDoc>(paths.invite(input.inviteToken));
    if (!invite) throw invalidInvite;
    const league = await tx.get<LeagueDoc>(paths.league(invite.leagueId));
    if (!league) throw invalidInvite;
    const leagueId = invite.leagueId;

    if (input.userId) {
      if (await tx.get<MemberDoc>(paths.member(leagueId, userId))) {
        return { status: 'member', leagueName: league.name, leagueId };
      }
      const existing = await tx.get<JoinRequestDoc>(paths.joinRequest(leagueId, userId));
      if (existing?.status === 'blocked') return { status: 'declined', leagueName: league.name };
      if (existing?.status === 'pending' && !isJoinRequestExpired(existing, now)) {
        return { status: 'pending', leagueName: league.name };
      }
      // Otherwise (no request, an expired one, or an approved one for someone since removed): start fresh.
    }

    const createdAt = now.toISOString();
    const expiresAt = joinRequestExpiresAt(now).toISOString();
    tx.set(paths.joinRequest(leagueId, userId), {
      displayName,
      status: 'pending',
      createdAt,
      expiresAt,
    } satisfies JoinRequestDoc);
    tx.set(paths.myRequest(userId, leagueId), {
      status: 'pending',
      createdAt,
      expiresAt,
    } satisfies MyRequestDoc);
    account?.write(tx);

    const outcome: JoinOutcome = { status: 'pending', leagueName: league.name };
    if (account) {
      outcome.recoveryToken = account.recoveryToken;
      outcome.newAccount = { userId, deviceToken: account.deviceToken };
    }
    return outcome;
  });
}

/** Requests waiting for a decision, oldest first. Expired requests are left out. */
export async function listPending(
  ctx: Ctx,
  adminId: string,
  leagueId: string,
): Promise<PendingRequestView[]> {
  await requireAdmin(ctx.db, leagueId, adminId);
  const now = ctx.now();
  const requests = await ctx.db.list<JoinRequestDoc>(paths.joinRequests(leagueId));
  return requests
    .filter(({ data }) => data.status === 'pending' && !isJoinRequestExpired(data, now))
    .map(({ id, data }) => ({
      userId: id,
      displayName: data.displayName,
      createdAt: data.createdAt,
      expiresAt: data.expiresAt,
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** How many requests are waiting, for the badge on an admin's home screen. */
export async function countPending(ctx: Ctx, leagueId: string): Promise<number> {
  const now = ctx.now();
  const requests = await ctx.db.list<JoinRequestDoc>(paths.joinRequests(leagueId));
  return requests.filter(
    ({ data }) => data.status === 'pending' && !isJoinRequestExpired(data, now),
  ).length;
}

export async function listBlocked(
  ctx: Ctx,
  adminId: string,
  leagueId: string,
): Promise<BlockedView[]> {
  await requireAdmin(ctx.db, leagueId, adminId);
  const requests = await ctx.db.list<JoinRequestDoc>(paths.joinRequests(leagueId));
  return requests
    .filter(({ data }) => data.status === 'blocked')
    .map(({ id, data }): BlockedView => {
      const view: BlockedView = { userId: id, displayName: data.displayName };
      if (data.decidedAt) view.decidedAt = data.decidedAt;
      return view;
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * Approves or blocks a pending request. Repeating the same decision is harmless. Contradicting a
 * decision already made is a conflict. An expired request cannot be approved or blocked.
 */
export async function decideRequest(
  ctx: Ctx,
  input: { adminId: string; leagueId: string; userId: string; decision: 'approve' | 'block' },
): Promise<void> {
  assertLeagueId(input.leagueId);
  assertUserId(input.userId);
  const now = ctx.now();
  const decidedAt = now.toISOString();

  await ctx.db.transact(async (tx) => {
    await requireAdmin(tx, input.leagueId, input.adminId);
    const request = await tx.get<JoinRequestDoc>(paths.joinRequest(input.leagueId, input.userId));
    if (!request) throw new DomainError('not-found', 'That request was not found.');

    const wanted = input.decision === 'approve' ? 'approved' : 'blocked';
    if (request.status === wanted) return; // already done: nothing to do
    if (request.status !== 'pending') {
      throw new DomainError('conflict', 'That request has already been decided.');
    }
    if (isJoinRequestExpired(request, now)) {
      throw new DomainError('gone', 'That request has expired. Ask them to send a new one.');
    }

    const decided: JoinRequestDoc = {
      ...request,
      status: wanted,
      decidedAt,
      decidedBy: input.adminId,
    };
    tx.set(paths.joinRequest(input.leagueId, input.userId), decided);
    tx.set(paths.myRequest(input.userId, input.leagueId), {
      status: wanted,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
    } satisfies MyRequestDoc);

    if (input.decision === 'approve') {
      tx.set(paths.member(input.leagueId, input.userId), {
        role: 'member',
        displayName: request.displayName,
        joinedAt: decidedAt,
      } satisfies MemberDoc);
      tx.set(paths.membership(input.userId, input.leagueId), {
        joinedAt: decidedAt,
      } satisfies MembershipDoc);
    }
  });
}

/** Lifts a block, so the person can send a new request. */
export async function unblock(
  ctx: Ctx,
  input: { adminId: string; leagueId: string; userId: string },
): Promise<void> {
  assertLeagueId(input.leagueId);
  assertUserId(input.userId);
  await ctx.db.transact(async (tx) => {
    await requireAdmin(tx, input.leagueId, input.adminId);
    const request = await tx.get<JoinRequestDoc>(paths.joinRequest(input.leagueId, input.userId));
    if (request?.status !== 'blocked') {
      throw new DomainError('not-found', 'That person is not blocked.');
    }
    tx.delete(paths.joinRequest(input.leagueId, input.userId));
    tx.delete(paths.myRequest(input.userId, input.leagueId));
  });
}
