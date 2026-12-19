import { applyRoundAction } from '@soundoff/shared';
import type { ActivePhase, Pacing, RoundState, RoundView } from '@soundoff/shared';
import { formatDateTime, formatSpan } from '../../format';

/** What a confirmation tells the admin before they end a phase or move a deadline. */
export type Effect =
  | { ok: true; headline: string; lines: string[]; footnote: string }
  | { ok: false; message: string }
  | { ok: 'nothing'; message: string };

const PHASE_NOUN: Record<ActivePhase, string> = { submission: 'Submissions', voting: 'Voting' };

const states = (rounds: readonly RoundView[]): RoundState[] =>
  rounds.map((r) => ({
    submissionOpensAt: r.submissionOpensAt,
    submissionClosesAt: r.submissionClosesAt,
    votingClosesAt: r.votingClosesAt,
    version: r.version,
  }));

const at = (iso: string, now: Date) => formatDateTime(iso, now);

/** What happens to the rounds after this one, in words, from the before and after schedules. */
function laterRounds(
  before: readonly RoundView[],
  after: readonly RoundState[],
  index: number,
  verb: 'earlier' | 'later' | 'same',
  shiftMs: number,
  now: Date,
): string[] {
  const firstLater = before[index];
  const last = before[before.length - 1];
  if (!firstLater || !last) return ['This is the last round, so no other round is affected.'];
  const newFirst = after[index] as RoundState;
  const newLast = after[after.length - 1] as RoundState;
  const range =
    before.length - index === 1 ? `Round ${index + 1}` : `Rounds ${index + 1} to ${before.length}`;
  if (verb === 'same') {
    return [
      `Nothing else moves. Round ${index + 1} still opens ${at(firstLater.submissionOpensAt, now)}.`,
    ];
  }
  return [
    `${range} move ${verb} by ${formatSpan(Math.abs(shiftMs))}.`,
    `Round ${index + 1} opens ${at(newFirst.submissionOpensAt, now)} instead of ${at(firstLater.submissionOpensAt, now)}.`,
    `The last round closes ${at(newLast.votingClosesAt, now)} instead of ${at(last.votingClosesAt, now)}.`,
  ];
}

/** Ending the running phase now. Uses the same rules as the server, so the preview matches. */
export function describeAdvance(
  rounds: readonly RoundView[],
  index: number,
  from: ActivePhase,
  pacing: Pacing,
  now: Date,
): Effect {
  const result = applyRoundAction(states(rounds), index, { type: 'advance', from }, now, pacing);
  if (!result.ok) return { ok: false, message: result.message };
  if (!result.changed) return { ok: 'nothing', message: 'That phase has already ended.' };

  const round = rounds[index - 1] as RoundView;
  const after = result.rounds[index - 1] as RoundState;
  const oldEnd = Date.parse(
    from === 'submission' ? round.submissionClosesAt : round.votingClosesAt,
  );
  const saved = oldEnd - now.getTime();
  const lines: string[] = [];

  if (from === 'submission') {
    const planned = Date.parse(round.votingClosesAt) - Date.parse(round.submissionClosesAt);
    const actual = Date.parse(after.votingClosesAt) - now.getTime();
    lines.push(
      `Songs can no longer be submitted. Voting opens now and closes ${at(after.votingClosesAt, now)}.`,
    );
    lines.push(
      pacing === 'dynamic'
        ? `Voting keeps its full length of ${formatSpan(planned)}.`
        : `Voting runs ${formatSpan(actual)}, ${formatSpan(actual - planned)} longer than the ${formatSpan(planned)} planned.`,
    );
  } else {
    lines.push(`Voting closes now and round ${index} moves on to its reveal.`);
  }
  lines.push(
    ...laterRounds(
      rounds,
      result.rounds,
      index,
      pacing === 'dynamic' ? 'earlier' : 'same',
      saved,
      now,
    ),
  );

  return {
    ok: true,
    headline: `End ${PHASE_NOUN[from].toLowerCase()} for round ${index} now?`,
    lines,
    footnote: 'This cannot be undone.',
  };
}

/** Moving the running phase's deadline later. */
export function describeExtend(
  rounds: readonly RoundView[],
  index: number,
  phase: ActivePhase,
  to: Date,
  now: Date,
): Effect {
  if (Number.isNaN(to.getTime())) return { ok: false, message: 'Choose a valid date and time.' };
  const result = applyRoundAction(
    states(rounds),
    index,
    { type: 'extend', phase, to: to.toISOString() },
    now,
  );
  if (!result.ok) return { ok: false, message: result.message };
  if (!result.changed) return { ok: 'nothing', message: 'That is already the deadline.' };

  const round = rounds[index - 1] as RoundView;
  const current = phase === 'submission' ? round.submissionClosesAt : round.votingClosesAt;
  const delta = to.getTime() - Date.parse(current);
  const lines = [
    `${PHASE_NOUN[phase]} close ${at(to.toISOString(), now)} instead of ${at(current, now)}, ${formatSpan(delta)} longer.`,
  ];
  if (phase === 'submission') {
    const after = result.rounds[index - 1] as RoundState;
    lines.push(
      `Voting is pushed back by the same amount and closes ${at(after.votingClosesAt, now)}.`,
    );
  }
  lines.push(...laterRounds(rounds, result.rounds, index, 'later', delta, now));

  return {
    ok: true,
    headline: `Extend ${PHASE_NOUN[phase].toLowerCase()} for round ${index}?`,
    lines,
    footnote: 'You can extend again later, but a deadline cannot be made shorter.',
  };
}
