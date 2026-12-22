import {
  buildStandings,
  leagueChampions,
  phaseAt,
  scoreRound,
  type PlayerResultView,
  type ResultsResponse,
  type RoundOutcome,
  type ScoredBallot,
  type StandingsResponse,
} from '@soundoff/shared';
import { requireAdmin, requireMember } from './access';
import type { Ctx } from './context';
import type { BallotDoc, LeagueDoc, MemberDoc, ResultsDoc, RoundDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';
import { parseIndex } from './rounds';
import { settleRound } from './settle';
import { scoringSongs } from './submissions';

/**
 * Results and standings (FR-8.x, FR-9.x). A revealed round's results are worked out from its
 * songs and final ballots, stored, and the round records its winner for King of the Hill. The
 * league standings are never stored: they are built from the stored results each time, so they
 * cannot drift from them. Everything here is safe to repeat, and gives the same answer.
 *
 * Nothing here runs before a round is revealed: `scoringSongs` refuses, and every entry point
 * checks the phase first. Results are shown to members only (FR-9.8).
 */

const FORMER = 'Former member';

/** The final ballots of a revealed round, once drafts have been finalized (FR-7.6). */
async function finalBallots(ctx: Ctx, leagueId: string, index: number): Promise<ScoredBallot[]> {
  const ballots: ScoredBallot[] = [];
  for (const { id: userId } of await ctx.db.list(paths.ballots(leagueId, index))) {
    const ballot = await ctx.db.get<BallotDoc>(paths.ballot(leagueId, index, userId));
    if (ballot?.status === 'final') ballots.push({ userId, votes: ballot.votes });
  }
  return ballots;
}

/**
 * Works out a revealed round's results and stores them, unless they are already stored (and
 * `rebuild` is not set). Records the round's winner, or clears it when nobody scored.
 */
export async function computeResults(
  ctx: Ctx,
  leagueId: string,
  index: number,
  rebuild = false,
): Promise<ResultsDoc> {
  const [league, round] = await Promise.all([
    ctx.db.get<LeagueDoc>(paths.league(leagueId)),
    ctx.db.get<RoundDoc>(paths.round(leagueId, index)),
  ]);
  if (!league || !round) throw new DomainError('not-found', 'Round not found.');
  if (phaseAt(round, ctx.now()) !== 'revealed') {
    throw new DomainError('conflict', 'The results are not out yet.');
  }
  if (!rebuild) {
    const stored = await ctx.db.get<ResultsDoc>(paths.result(leagueId, index));
    if (stored && round.resultsComputedAt) return stored;
  }

  await settleRound(ctx, leagueId, index);
  const songs = await scoringSongs(ctx, leagueId, index);
  const ballots = await finalBallots(ctx, leagueId, index);
  const results = scoreRound(songs, ballots, league.settings, `${leagueId}:${index}`);

  // Names as they are now; someone who has left keeps the name from the earlier computation.
  const earlier = (await ctx.db.get<ResultsDoc>(paths.result(leagueId, index)))?.names ?? {};
  const names: Record<string, string> = {};
  for (const player of results.players) {
    const member = await ctx.db.get<MemberDoc>(paths.member(leagueId, player.userId));
    names[player.userId] = member?.displayName ?? earlier[player.userId] ?? FORMER;
  }

  const doc: ResultsDoc = { computedAt: ctx.now().toISOString(), names, results };
  await ctx.db.transact(async (tx) => {
    const current = await tx.get<RoundDoc>(paths.round(leagueId, index));
    if (!current) return;
    const rest: RoundDoc = { ...current };
    delete rest.winnerUserId; // replaced below, or cleared when nobody scored
    tx.set(paths.result(leagueId, index), doc);
    tx.set(paths.round(leagueId, index), {
      ...rest,
      ...(results.winnerUserId === null ? {} : { winnerUserId: results.winnerUserId }),
      resultsComputedAt: doc.computedAt,
      version: current.version + 1,
    } satisfies RoundDoc);
  });
  return doc;
}

/**
 * Makes sure every revealed round of a league has its results and winner recorded. Until the
 * scheduler of Milestone 5 exists this is what turns a closed round into a winner, so King of the
 * Hill can read it. A no-op for anyone who is not a member, and for a league not launched.
 */
export async function settleRevealedRounds(
  ctx: Ctx,
  userId: string,
  leagueId: string,
): Promise<void> {
  if (!(await ctx.db.get<MemberDoc>(paths.member(leagueId, userId)))) return;
  for (const { id, data } of await ctx.db.list<RoundDoc>(paths.rounds(leagueId))) {
    if (!data.resultsComputedAt && phaseAt(data, ctx.now()) === 'revealed') {
      await computeResults(ctx, leagueId, Number(id));
    }
  }
}

/** A revealed round's results, for league members (FR-9.1, FR-9.8). */
export async function getResults(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<ResultsResponse> {
  await requireMember(ctx.db, leagueId, userId);
  const index = parseIndex(indexParam);
  const doc = await computeResults(ctx, leagueId, index);
  return toResponse(index, doc);
}

function toResponse(index: number, doc: ResultsDoc): ResultsResponse {
  const players: PlayerResultView[] = doc.results.players.map((p) => ({
    ...p,
    displayName: doc.names[p.userId] ?? FORMER,
  }));
  return {
    index,
    computedAt: doc.computedAt,
    songs: doc.results.songs,
    players,
    leaders: doc.results.leaders,
    winnerUserId: doc.results.winnerUserId,
  };
}

/**
 * The league standings from the stored results of every revealed round (FR-8.4, FR-8.14). People
 * who have left the league are not listed (FR-9.9); what they gave and received still counts for
 * everyone else. The champion is named only once the final round has been revealed.
 */
export async function getStandings(
  ctx: Ctx,
  userId: string,
  leagueId: string,
): Promise<StandingsResponse> {
  await requireMember(ctx.db, leagueId, userId);
  const league = await ctx.db.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  const roundCount = league.launch?.roundCount ?? 0;
  await settleRevealedRounds(ctx, userId, leagueId);

  const members = new Map<string, string>();
  for (const m of await ctx.db.list<MemberDoc>(paths.members(leagueId))) {
    members.set(m.id, m.data.displayName);
  }

  const outcomes: RoundOutcome[][] = [];
  const rounds: StandingsResponse['rounds'] = [];
  const revealed = (await ctx.db.list<RoundDoc>(paths.rounds(leagueId)))
    .map((r) => r.data)
    .filter((r) => r.resultsComputedAt)
    .sort((a, b) => a.index - b.index);
  for (const round of revealed) {
    const doc = await ctx.db.get<ResultsDoc>(paths.result(leagueId, round.index));
    if (!doc) continue;
    outcomes.push(
      doc.results.players
        .filter((p) => members.has(p.userId))
        .map((p) => ({
          userId: p.userId,
          score: p.score,
          maxScore: p.maxScore,
          voterIds: p.voterIds,
          downReceived: p.downReceived,
          downVoterIds: p.downVoterIds,
          absent: p.absent,
        })),
    );
    const winner = doc.results.winnerUserId;
    rounds.push({
      index: round.index,
      winnerUserId: winner,
      winnerName: winner === null ? null : (doc.names[winner] ?? FORMER),
    });
  }

  const standings = buildStandings(outcomes);
  const complete = roundCount > 0 && revealed.length === roundCount;
  return {
    roundCount,
    revealedRounds: revealed.length,
    complete,
    entries: standings.map((s) => ({ ...s, displayName: members.get(s.userId) ?? FORMER })),
    champions: complete ? leagueChampions(standings) : [],
    rounds,
  };
}

/**
 * Admin only: rebuilds one round's results, or every revealed round's, from the raw ballots
 * (FR-9.7). Returns how many rounds were rebuilt. Rounds that are not revealed yet are skipped.
 */
export async function recomputeResults(
  ctx: Ctx,
  actorId: string,
  leagueId: string,
  indexParam: string | null,
): Promise<{ rebuilt: number }> {
  await requireAdmin(ctx.db, leagueId, actorId);
  if (indexParam !== null) {
    await computeResults(ctx, leagueId, parseIndex(indexParam), true);
    return { rebuilt: 1 };
  }
  let rebuilt = 0;
  for (const { id, data } of await ctx.db.list<RoundDoc>(paths.rounds(leagueId))) {
    if (phaseAt(data, ctx.now()) !== 'revealed') continue;
    await computeResults(ctx, leagueId, Number(id), true);
    rebuilt += 1;
  }
  return { rebuilt };
}
