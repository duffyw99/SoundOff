import { LEAGUE_ID_FORMAT, USER_ID_FORMAT } from '../auth/tokens';
import type { Db } from '../db/db';
import { DomainError } from './errors';
import type { MemberDoc } from './docs';
import { paths } from './paths';

/** Anything that can read a document: the database itself, or a transaction. */
export type Reader = Pick<Db, 'get'>;

export function assertLeagueId(value: string): void {
  if (!LEAGUE_ID_FORMAT.test(value)) throw new DomainError('not-found', 'League not found.');
}

export function assertUserId(value: string): void {
  if (!USER_ID_FORMAT.test(value)) throw new DomainError('not-found', 'Person not found.');
}

/** The caller's membership. Non-members get "not found", so a league's existence is not revealed. */
export async function requireMember(
  reader: Reader,
  leagueId: string,
  userId: string,
): Promise<MemberDoc> {
  assertLeagueId(leagueId);
  const member = await reader.get<MemberDoc>(paths.member(leagueId, userId));
  if (!member) throw new DomainError('not-found', 'League not found.');
  return member;
}

/** The caller's membership, which must be an admin or the league owner. */
export async function requireAdmin(
  reader: Reader,
  leagueId: string,
  userId: string,
): Promise<MemberDoc> {
  const member = await requireMember(reader, leagueId, userId);
  if (member.role !== 'owner' && member.role !== 'admin') {
    throw new DomainError('forbidden', 'Only league admins can do that.');
  }
  return member;
}
