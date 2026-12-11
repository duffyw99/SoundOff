import type { LeagueRole, MemberView } from '@soundoff/shared';
import { assertLeagueId, assertUserId, requireAdmin, requireMember } from './access';
import type { Ctx } from './context';
import type { JoinRequestDoc, MemberDoc, MyRequestDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';

const ROLE_ORDER: Record<LeagueRole, number> = { owner: 0, admin: 1, member: 2 };

export async function listMembers(
  ctx: Ctx,
  userId: string,
  leagueId: string,
): Promise<MemberView[]> {
  await requireMember(ctx.db, leagueId, userId);
  const members = await ctx.db.list<MemberDoc>(paths.members(leagueId));
  return members
    .map(({ id, data }) => ({
      userId: id,
      displayName: data.displayName,
      role: data.role,
      joinedAt: data.joinedAt,
    }))
    .sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName),
    );
}

/**
 * Removes a member. Admins can remove members, and only the owner can remove an admin. The owner
 * cannot be removed. With `block`, the person is also blocked from asking to join again.
 */
export async function removeMember(
  ctx: Ctx,
  input: { actorId: string; leagueId: string; userId: string; block: boolean },
): Promise<void> {
  assertLeagueId(input.leagueId);
  assertUserId(input.userId);
  if (input.actorId === input.userId) {
    throw new DomainError('conflict', 'Use "leave league" to remove yourself.');
  }
  const now = ctx.now().toISOString();

  await ctx.db.transact(async (tx) => {
    const actor = await requireAdmin(tx, input.leagueId, input.actorId);
    const target = await tx.get<MemberDoc>(paths.member(input.leagueId, input.userId));
    if (!target) throw new DomainError('not-found', 'That person is not a member.');
    if (target.role === 'owner') {
      throw new DomainError('forbidden', 'The league owner cannot be removed.');
    }
    if (target.role === 'admin' && actor.role !== 'owner') {
      throw new DomainError('forbidden', 'Only the league owner can remove an admin.');
    }
    const existingRequest = input.block
      ? await tx.get<JoinRequestDoc>(paths.joinRequest(input.leagueId, input.userId))
      : undefined;

    tx.delete(paths.member(input.leagueId, input.userId));
    tx.delete(paths.membership(input.userId, input.leagueId));

    if (input.block) {
      const blocked: JoinRequestDoc = {
        displayName: existingRequest?.displayName ?? target.displayName,
        createdAt: existingRequest?.createdAt ?? now,
        expiresAt: existingRequest?.expiresAt ?? now,
        status: 'blocked',
        decidedAt: now,
        decidedBy: input.actorId,
      };
      tx.set(paths.joinRequest(input.leagueId, input.userId), blocked);
      tx.set(paths.myRequest(input.userId, input.leagueId), {
        status: 'blocked',
        createdAt: blocked.createdAt,
        expiresAt: blocked.expiresAt,
      } satisfies MyRequestDoc);
    }
  });
}

/** Makes a member an admin, or an admin an ordinary member. Only the league owner may. */
export async function setRole(
  ctx: Ctx,
  input: { actorId: string; leagueId: string; userId: string; role: unknown },
): Promise<void> {
  assertLeagueId(input.leagueId);
  assertUserId(input.userId);
  if (input.role !== 'admin' && input.role !== 'member') {
    throw new DomainError('invalid', 'The role must be "admin" or "member".');
  }
  const role = input.role;

  await ctx.db.transact(async (tx) => {
    const actor = await requireMember(tx, input.leagueId, input.actorId);
    if (actor.role !== 'owner') {
      throw new DomainError('forbidden', 'Only the league owner can change roles.');
    }
    const target = await tx.get<MemberDoc>(paths.member(input.leagueId, input.userId));
    if (!target) throw new DomainError('not-found', 'That person is not a member.');
    if (target.role === 'owner') {
      throw new DomainError('forbidden', "The owner's role cannot be changed.");
    }
    tx.set(paths.member(input.leagueId, input.userId), { ...target, role });
  });
}

/** A member leaves a league. The owner cannot, since the league would have nobody in charge. */
export async function leaveLeague(ctx: Ctx, userId: string, leagueId: string): Promise<void> {
  await ctx.db.transact(async (tx) => {
    const member = await requireMember(tx, leagueId, userId);
    if (member.role === 'owner') {
      throw new DomainError('conflict', 'The owner cannot leave the league.');
    }
    tx.delete(paths.member(leagueId, userId));
    tx.delete(paths.membership(userId, leagueId));
  });
}
