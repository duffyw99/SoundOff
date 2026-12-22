import { phaseAt } from '@soundoff/shared';
import type { Ctx } from './context';
import type { BallotDoc, LeagueDoc, MemberDoc, RoundDoc } from './docs';
import { paths } from './paths';
import { endVotingNow } from './rounds';
import { submitterCounts } from './submissions';

/**
 * What happens when voting ends: drafts become final ballots (FR-7.6), and voting can end early
 * once everyone has voted (FR-3.12). Also who counts as absent (FR-8.8), for the results of
 * Milestone 4. Everything here is safe to repeat.
 */

/**
 * Makes every draft ballot of a round final, once voting has closed. A draft goes in as it stands,
 * with unspent points simply not given. Final ballots are left alone. Does nothing while voting is
 * still open. Returns how many drafts it finalized.
 */
export async function settleRound(ctx: Ctx, leagueId: string, index: number): Promise<number> {
  const round = await ctx.db.get<RoundDoc>(paths.round(leagueId, index));
  if (!round || phaseAt(round, ctx.now()) !== 'revealed') return 0;

  let finalized = 0;
  for (const { id: owner } of await ctx.db.list(paths.ballots(leagueId, index))) {
    const done = await ctx.db.transact(async (tx) => {
      const ballot = await tx.get<BallotDoc>(paths.ballot(leagueId, index, owner));
      if (!ballot || ballot.status === 'final') return false;
      // Stamped with the moment voting closed, not the moment someone happened to ask.
      tx.set(paths.ballot(leagueId, index, owner), {
        ...ballot,
        status: 'final',
        finalizedAt: round.votingClosesAt,
      } satisfies BallotDoc);
      return true;
    });
    if (done) finalized += 1;
  }
  return finalized;
}

/**
 * The people expected to vote: members who submitted a song and have at least one other song to
 * score. Someone with nothing to score is not waited for (FR-7.15), and neither is someone who
 * has left the league.
 */
async function expectedVoters(ctx: Ctx, leagueId: string, index: number): Promise<string[]> {
  const counts = await submitterCounts(ctx, leagueId, index);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const voters: string[] = [];
  for (const [userId, own] of counts) {
    if (total - own < 1) continue;
    if (await ctx.db.get<MemberDoc>(paths.member(leagueId, userId))) voters.push(userId);
  }
  return voters;
}

/**
 * In a league with Dynamic pacing, ends voting at once when every member who submitted a song has
 * submitted a final ballot (FR-3.12), then settles the round. Returns true if voting has now ended
 * because of it. In Steady pacing, or while anyone is still to vote, it does nothing.
 */
export async function closeVotingIfEveryoneVoted(
  ctx: Ctx,
  leagueId: string,
  index: number,
): Promise<boolean> {
  const [league, round] = await Promise.all([
    ctx.db.get<LeagueDoc>(paths.league(leagueId)),
    ctx.db.get<RoundDoc>(paths.round(leagueId, index)),
  ]);
  if (!league || !round || league.settings.pacing !== 'dynamic') return false;
  if (phaseAt(round, ctx.now()) !== 'voting') return false;

  const voters = await expectedVoters(ctx, leagueId, index);
  if (voters.length === 0) return false;
  for (const userId of voters) {
    const ballot = await ctx.db.get<BallotDoc>(paths.ballot(leagueId, index, userId));
    if (ballot?.status !== 'final') return false;
  }
  await endVotingNow(ctx, leagueId, index);
  await settleRound(ctx, leagueId, index);
  return true;
}

/**
 * The members who submitted a song but cast no ballot at all (FR-8.8): they are left out of the
 * round's ranking. A ballot counts if it gives at least one point or comment, so a draft finalized
 * at the deadline with points unspent still counts, and one saved empty does not. Someone with
 * nothing to score is never absent. Only meaningful once voting has closed; it settles first.
 */
export async function absentees(ctx: Ctx, leagueId: string, index: number): Promise<string[]> {
  const round = await ctx.db.get<RoundDoc>(paths.round(leagueId, index));
  if (!round || phaseAt(round, ctx.now()) !== 'revealed') return [];
  await settleRound(ctx, leagueId, index);

  const counts = await submitterCounts(ctx, leagueId, index);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const absent: string[] = [];
  for (const [userId, own] of counts) {
    if (total - own < 1) continue;
    const ballot = await ctx.db.get<BallotDoc>(paths.ballot(leagueId, index, userId));
    if (!ballot || Object.keys(ballot.votes).length === 0) absent.push(userId);
  }
  return absent.sort();
}
