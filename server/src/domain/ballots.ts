import {
  checkBallot,
  phaseAt,
  voterLimits,
  type BallotMode,
  type BallotProblem,
  type BallotResponse,
  type BallotSong,
  type BallotView,
  type RoundPhase,
  type SaveBallotResponse,
} from '@soundoff/shared';
import { requireMember, type Reader } from './access';
import type { Ctx } from './context';
import type { BallotDoc, LeagueDoc, RoundDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';
import { parseIndex } from './rounds';
import { closeVotingIfEveryoneVoted, settleRound } from './settle';
import { ballotSongs } from './submissions';

/**
 * Ballots (FR-7.x). A ballot is the caller's own and is only ever read or written by its owner:
 * nothing here lists ballots or reads one on behalf of someone else (FR-7.12). Songs are known
 * here only as IDs and "is it mine", through `ballotSongs`.
 */

const toView = (doc: BallotDoc): BallotView => ({
  status: doc.status,
  votes: doc.votes,
  updatedAt: doc.updatedAt,
  finalizedAt: doc.finalizedAt,
});

interface Loaded {
  league: LeagueDoc;
  round: RoundDoc;
  index: number;
  phase: RoundPhase;
}

async function load(
  ctx: Ctx,
  reader: Reader,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<Loaded> {
  await requireMember(reader, leagueId, userId);
  const league = await reader.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  const index = parseIndex(indexParam);
  const round = league.launch
    ? await reader.get<RoundDoc>(paths.round(leagueId, index))
    : undefined;
  if (!round) throw new DomainError('not-found', 'Round not found.');
  return { league, round, index, phase: phaseAt(round, ctx.now()) };
}

const NOT_VOTING: Record<RoundPhase, string> = {
  scheduled: 'Voting has not opened yet.',
  submission: 'Voting has not opened yet.',
  voting: '',
  revealed: 'Voting for this round has closed.',
};

const NOT_A_SUBMITTER =
  'Only people who submitted a song in this round can vote. You can still listen.';

/** Why this person cannot vote right now, or null when they can (FR-7.10). */
function reasonCannotVote(phase: RoundPhase, songs: readonly BallotSong[]): string | null {
  if (phase !== 'voting') return NOT_VOTING[phase];
  if (!songs.some((s) => s.mine)) return NOT_A_SUBMITTER;
  return null;
}

function refuse(problems: BallotProblem[]): never {
  const first = problems[0]?.message ?? 'That ballot cannot be used.';
  const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : '';
  throw new DomainError('invalid', `${first}${more}`, { problems });
}

/** The caller's own ballot, and whether and why they can or cannot vote. */
export async function getBallot(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<BallotResponse> {
  const first = await load(ctx, ctx.db, userId, leagueId, indexParam);
  // Voting has closed: any drafts become final, and then this read shows the final state.
  if (first.phase === 'revealed') await settleRound(ctx, leagueId, first.index);
  const { league, index, phase } = first;
  const doc = await ctx.db.get<BallotDoc>(paths.ballot(leagueId, index, userId));
  if (phase === 'scheduled' || phase === 'submission') {
    // Nothing about the round's songs is told to anyone before voting opens, not even how many.
    return { phase, canVote: false, reason: NOT_VOTING[phase], limits: null, ballot: null };
  }
  const songs = await ballotSongs(ctx, leagueId, index, userId);
  const reason = reasonCannotVote(phase, songs);
  const votable = songs.filter((s) => !s.mine).length;
  return {
    phase,
    canVote: reason === null,
    reason,
    limits: voterLimits(league.settings, votable),
    ballot: doc ? toView(doc) : null,
  };
}

async function store(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  body: Record<string, unknown>,
  mode: BallotMode,
): Promise<SaveBallotResponse> {
  const first = await load(ctx, ctx.db, userId, leagueId, indexParam);
  if (first.phase !== 'voting') throw new DomainError('conflict', NOT_VOTING[first.phase]);
  const { index } = first;
  // Songs cannot change once voting has opened, so this is safe to read outside the transaction.
  const songs = await ballotSongs(ctx, leagueId, index, userId);
  const reason = reasonCannotVote('voting', songs);
  if (reason) throw new DomainError('forbidden', reason);

  const saved = await ctx.db.transact(async (tx) => {
    const { league, phase } = await load(ctx, tx, userId, leagueId, indexParam);
    const existing = await tx.get<BallotDoc>(paths.ballot(leagueId, index, userId));
    if (phase !== 'voting') throw new DomainError('conflict', NOT_VOTING[phase]);
    if (existing?.status === 'final') {
      throw new DomainError('conflict', 'Your ballot has been submitted and is locked.');
    }

    // Submitting without a body uses the saved draft.
    const input = 'votes' in body ? body.votes : mode === 'final' ? (existing?.votes ?? {}) : null;
    if (input === null) throw new DomainError('invalid', 'Send the votes to save.');
    const result = checkBallot(input, songs, league.settings, mode);
    if (!result.ok) refuse(result.problems);

    const now = ctx.now().toISOString();
    const doc: BallotDoc = {
      status: mode === 'final' ? 'final' : 'draft',
      votes: result.votes,
      updatedAt: now,
      finalizedAt: mode === 'final' ? now : null,
    };
    tx.set(paths.ballot(leagueId, index, userId), doc);
    return { ballot: toView(doc), unspentUp: result.unspentUp, unspentDown: result.unspentDown };
  });

  // The last person to vote ends voting at once in Dynamic pacing (FR-3.12). The ballot is already
  // saved, so a failure here must not make it look as if it was not.
  if (mode === 'final') {
    const closed = await closeVotingIfEveryoneVoted(ctx, leagueId, index).catch(() => false);
    if (closed) return { ...saved, votingClosed: true };
  }
  return saved;
}

/** Saves the caller's draft. It may leave points unspent, and it replaces the previous draft. */
export const saveBallot = (
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  body: Record<string, unknown>,
) => store(ctx, userId, leagueId, indexParam, body, 'draft');

/**
 * Submits the caller's ballot as final, which locks it (FR-7.16). Every point has to be spent
 * (FR-7.15). The votes come in the request, or else the saved draft is used.
 */
export const submitBallot = (
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  body: Record<string, unknown>,
) => store(ctx, userId, leagueId, indexParam, body, 'final');

/** Removes every ballot of one round. Used when a league is deleted. */
export async function deleteRoundBallots(ctx: Ctx, leagueId: string, index: number): Promise<void> {
  for (const { id: owner } of await ctx.db.list(paths.ballots(leagueId, index))) {
    await ctx.db.delete(paths.ballot(leagueId, index, owner));
  }
}
