import {
  isJoinRequestExpired,
  type MeResponse,
  type MyLeague,
  type MyRequest,
} from '@soundoff/shared';
import type { Ctx } from './context';
import type { AppConfigDoc, LeagueDoc, MemberDoc, MembershipDoc, MyRequestDoc } from './docs';
import { countPending } from './joinRequests';
import { paths } from './paths';
import type { SignedInUser } from './users';

export type LeagueCreationPolicy = 'owner' | 'members';

/** Whether this person may create a new league under the app's policy. */
export function canCreateLeagues(
  policy: LeagueCreationPolicy,
  isOwner: boolean,
  leagueCount: number,
): boolean {
  if (isOwner) return true;
  return policy === 'members' && leagueCount > 0;
}

/** Everything the home screen needs: who I am, my leagues, and the state of my join requests. */
export async function buildMe(
  ctx: Ctx,
  user: SignedInUser,
  policy: LeagueCreationPolicy,
): Promise<MeResponse> {
  const [config, memberships, myRequests] = await Promise.all([
    ctx.db.get<AppConfigDoc>(paths.appConfig),
    ctx.db.list<MembershipDoc>(paths.memberships(user.id)),
    ctx.db.list<MyRequestDoc>(paths.myRequests(user.id)),
  ]);

  const leagueResults = await Promise.all(
    memberships.map(async ({ id: leagueId }): Promise<MyLeague | undefined> => {
      const [league, member] = await Promise.all([
        ctx.db.get<LeagueDoc>(paths.league(leagueId)),
        ctx.db.get<MemberDoc>(paths.member(leagueId, user.id)),
      ]);
      if (!league || !member) return undefined;
      const mine: MyLeague = { id: leagueId, name: league.name, role: member.role };
      if (member.role === 'owner' || member.role === 'admin') {
        mine.pendingRequests = await countPending(ctx, leagueId);
      }
      return mine;
    }),
  );
  const leagues = leagueResults
    .filter((l): l is MyLeague => l !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name));

  const now = ctx.now();
  const memberOf = new Set(leagues.map((l) => l.id));
  const requestResults = await Promise.all(
    myRequests.map(async ({ id: leagueId, data }): Promise<MyRequest | undefined> => {
      if (data.status === 'approved' || memberOf.has(leagueId)) return undefined;
      const league = await ctx.db.get<LeagueDoc>(paths.league(leagueId));
      if (!league) return undefined;
      const status: MyRequest['status'] =
        data.status === 'blocked'
          ? 'declined'
          : isJoinRequestExpired(data, now)
            ? 'expired'
            : 'pending';
      return {
        leagueId,
        leagueName: league.name,
        status,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
      };
    }),
  );
  const requests = requestResults
    .filter((r): r is MyRequest => r !== undefined)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const isOwner = config?.ownerUserId === user.id;
  return {
    user: { id: user.id, displayName: user.displayName },
    isOwner,
    canCreateLeagues: canCreateLeagues(policy, isOwner, leagues.length),
    leagues,
    requests,
  };
}
