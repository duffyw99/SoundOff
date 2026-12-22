import {
  DEFAULT_LEAGUE_SETTINGS,
  normalizeLeagueName,
  resolveLeagueSettings,
  type LeagueSettings,
  type LeagueView,
} from '@soundoff/shared';
import { TOKEN_FORMAT } from '../auth/tokens';
import type { Ctx } from './context';
import type { InviteDoc, LeagueDoc, MemberDoc, MembershipDoc } from './docs';
import { DomainError } from './errors';
import { assertLeagueId, requireAdmin, requireMember } from './access';
import { paths } from './paths';
import { deleteRoundBallots } from './ballots';
import { deleteRoundSongs } from './submissions';
import type { SignedInUser } from './users';

function cleanName(input: unknown): string {
  if (typeof input !== 'string') throw new DomainError('invalid', 'A league name is required.');
  const result = normalizeLeagueName(input);
  if (result.ok) return result.value;
  const messages = {
    empty: 'A league name is required.',
    'too-long': 'That league name is too long.',
    'invalid-characters': 'That league name has characters that are not allowed.',
  } as const;
  throw new DomainError('invalid', messages[result.reason]);
}

function cleanSettings(input: unknown, base?: LeagueSettings): LeagueSettings {
  const result = resolveLeagueSettings(input, base);
  if (!result.ok)
    throw new DomainError('invalid', `Invalid settings: ${result.errors.join('; ')}.`);
  return result.value;
}

function toView(
  leagueId: string,
  league: LeagueDoc,
  member: MemberDoc,
  includeInvite: boolean,
): LeagueView {
  const view: LeagueView = {
    id: leagueId,
    name: league.name,
    role: member.role,
    createdAt: league.createdAt,
    // Leagues saved before a setting existed lack it: show the default rather than nothing.
    settings: { ...DEFAULT_LEAGUE_SETTINGS, ...league.settings },
    launched: league.launch !== undefined,
  };
  if (includeInvite) view.inviteToken = league.inviteToken;
  return view;
}

/** Settings that shape the schedule and how themes are chosen cannot change once rounds exist. */
const LOCKED_AFTER_LAUNCH = [
  'rounds',
  'submissionDays',
  'votingDays',
  'pacing',
  'themeStyle',
] as const;

function assertScheduleSettingsUnchanged(before: LeagueSettings, after: LeagueSettings): void {
  const changed = LOCKED_AFTER_LAUNCH.filter((key) => before[key] !== after[key]);
  if (changed.length > 0) {
    throw new DomainError(
      'conflict',
      `These settings cannot change after the league is launched: ${changed.join(', ')}.`,
    );
  }
}

const isAdminRole = (role: MemberDoc['role']) => role === 'owner' || role === 'admin';

/** Creates a league. The creator becomes its owner, and a first invite link is made. */
export async function createLeague(
  ctx: Ctx,
  creator: SignedInUser,
  input: { name: unknown; settings?: unknown },
): Promise<LeagueView> {
  const name = cleanName(input.name);
  const settings = cleanSettings(input.settings);
  const leagueId = `l_${ctx.token(16)}`;
  const inviteToken = ctx.token(16);
  const createdAt = ctx.now().toISOString();

  const league: LeagueDoc = { name, createdAt, createdBy: creator.id, inviteToken, settings };
  const member: MemberDoc = {
    role: 'owner',
    displayName: creator.displayName,
    joinedAt: createdAt,
  };

  await ctx.db.transact(async (tx) => {
    tx.set(paths.league(leagueId), league);
    tx.set(paths.invite(inviteToken), { leagueId } satisfies InviteDoc);
    tx.set(paths.member(leagueId, creator.id), member);
    tx.set(paths.membership(creator.id, leagueId), { joinedAt: createdAt } satisfies MembershipDoc);
  });
  return toView(leagueId, league, member, true);
}

/** A league as one of its members sees it. The invite link is included for admins only. */
export async function getLeague(ctx: Ctx, userId: string, leagueId: string): Promise<LeagueView> {
  const member = await requireMember(ctx.db, leagueId, userId);
  const league = await ctx.db.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  return toView(leagueId, league, member, isAdminRole(member.role));
}

/** Renames a league and/or changes its settings. Admins only. */
export async function updateLeague(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  patch: { name?: unknown; settings?: unknown },
): Promise<LeagueView> {
  if (patch.name === undefined && patch.settings === undefined) {
    throw new DomainError('invalid', 'Nothing to change.');
  }
  const name = patch.name === undefined ? undefined : cleanName(patch.name);

  return ctx.db.transact(async (tx) => {
    const member = await requireAdmin(tx, leagueId, userId);
    const league = await tx.get<LeagueDoc>(paths.league(leagueId));
    if (!league) throw new DomainError('not-found', 'League not found.');

    const settings =
      patch.settings === undefined
        ? league.settings
        : cleanSettings(patch.settings, league.settings);
    if (league.launch) assertScheduleSettingsUnchanged(league.settings, settings);

    const updated: LeagueDoc = { ...league, name: name ?? league.name, settings };
    tx.set(paths.league(leagueId), updated);
    return toView(leagueId, updated, member, true);
  });
}

/**
 * Replaces the invite link ("regenerate", which also turns a revoked link back on) or turns it
 * off ("revoke"). The old link stops working immediately. Returns the new token, or null.
 */
export async function changeInvite(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  action: 'regenerate' | 'revoke',
): Promise<string | null> {
  const newToken = action === 'regenerate' ? ctx.token(16) : null;
  await ctx.db.transact(async (tx) => {
    await requireAdmin(tx, leagueId, userId);
    const league = await tx.get<LeagueDoc>(paths.league(leagueId));
    if (!league) throw new DomainError('not-found', 'League not found.');

    if (league.inviteToken) tx.delete(paths.invite(league.inviteToken));
    if (newToken) tx.set(paths.invite(newToken), { leagueId } satisfies InviteDoc);
    tx.set(paths.league(leagueId), { ...league, inviteToken: newToken } satisfies LeagueDoc);
  });
  return newToken;
}

/** What a stranger holding an invite link may learn: only the league's name. */
export async function getInvite(ctx: Ctx, token: string): Promise<{ leagueName: string }> {
  const notFound = new DomainError('not-found', 'This invite link is not valid.');
  if (!TOKEN_FORMAT.test(token)) throw notFound;
  const invite = await ctx.db.get<InviteDoc>(paths.invite(token));
  if (!invite) throw notFound;
  const league = await ctx.db.get<LeagueDoc>(paths.league(invite.leagueId));
  if (!league) throw notFound;
  return { leagueName: league.name };
}

export { assertLeagueId };

/**
 * Deletes a league and everything in it: members, join requests, rounds, songs and the invite
 * link. Admins only, and the caller must type the league's name, so a stray tap cannot do it.
 * It cannot be undone.
 *
 * A league can hold more than one transaction may write, so this deletes in steps. The order
 * matters: the invite goes first (nobody new can join), the league document and the caller's own
 * membership go last, so an admin can run it again if it stops part way.
 */
export async function deleteLeague(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  confirmName: unknown,
): Promise<void> {
  await requireAdmin(ctx.db, leagueId, userId);
  const league = await ctx.db.get<LeagueDoc>(paths.league(leagueId));
  if (league) {
    if (typeof confirmName !== 'string' || confirmName.trim() !== league.name) {
      throw new DomainError('invalid', 'Type the exact name of the league to delete it.');
    }
    if (league.inviteToken) await ctx.db.delete(paths.invite(league.inviteToken));
  }

  const rounds = await ctx.db.list(paths.rounds(leagueId));
  for (const { id } of rounds) {
    const index = Number(id);
    await deleteRoundBallots(ctx, leagueId, index);
    await deleteRoundSongs(ctx, leagueId, index);
    await ctx.db.delete(paths.round(leagueId, index));
    await ctx.db.delete(paths.result(leagueId, index));
  }

  for (const { id: requester } of await ctx.db.list(paths.joinRequests(leagueId))) {
    await ctx.db.delete(paths.joinRequest(leagueId, requester));
    await ctx.db.delete(paths.myRequest(requester, leagueId));
  }

  const members = await ctx.db.list(paths.members(leagueId));
  for (const { id: member } of members) {
    if (member === userId) continue;
    await ctx.db.delete(paths.membership(member, leagueId));
    await ctx.db.delete(paths.member(leagueId, member));
  }

  await ctx.db.delete(paths.league(leagueId));
  await ctx.db.delete(paths.membership(userId, leagueId));
  await ctx.db.delete(paths.member(leagueId, userId));
}
