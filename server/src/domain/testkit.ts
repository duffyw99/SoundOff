import { randomToken } from '../auth/tokens';
import type { Db } from '../db/db';
import { MemoryDb } from '../db/memoryDb';
import { createFakeProvider } from '../music/fake';
import type { Ctx } from './context';
import { createLeague } from './leagues';
import { decideRequest, requestToJoin } from './joinRequests';
import { bootstrapOwner } from './setup';

export const DAY = 24 * 60 * 60 * 1000;

/** A domain context on an in-memory database, with a clock the test controls. */
export function makeHarness(start = new Date('2026-12-10T12:00:00.000Z'), db: Db = new MemoryDb()) {
  let nowMs = start.getTime();
  const ctx: Ctx = {
    db,
    now: () => new Date(nowMs),
    token: randomToken,
    pepper: 'test-pepper',
    music: createFakeProvider(),
  };
  return {
    ctx,
    advance(ms: number) {
      nowMs += ms;
    },
    get nowMs() {
      return nowMs;
    },
  };
}

export type Harness = ReturnType<typeof makeHarness>;

/** An owner account with one league. */
export async function seedLeague(h: Harness, leagueName = 'Friday Picks') {
  const owner = await bootstrapOwner(h.ctx, 'Olivia');
  const ownerUser = { id: owner.userId, displayName: 'Olivia' };
  const league = await createLeague(h.ctx, ownerUser, { name: leagueName });
  return {
    owner: ownerUser,
    ownerAccount: owner,
    league,
    inviteToken: league.inviteToken as string,
  };
}

/** A new person using an invite link for the first time (a new browser). */
export async function newRequester(h: Harness, inviteToken: string, displayName: string) {
  const outcome = await requestToJoin(h.ctx, { inviteToken, displayName });
  if (!outcome.newAccount) throw new Error('expected a new account');
  return { ...outcome, userId: outcome.newAccount.userId };
}

/** A person who asked to join and was approved by `adminId`. */
export async function approvedMember(
  h: Harness,
  league: { id: string },
  inviteToken: string,
  adminId: string,
  displayName: string,
) {
  const requester = await newRequester(h, inviteToken, displayName);
  await decideRequest(h.ctx, {
    adminId,
    leagueId: league.id,
    userId: requester.userId,
    decision: 'approve',
  });
  return requester;
}
