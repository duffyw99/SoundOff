/**
 * The round phase state machine (FR-3.2 to FR-3.4).
 *
 * A round's phase is never stored: it is worked out from the round's three instants and the
 * current time. That makes the scheduler's automatic transitions idempotent by construction (the
 * same clock always gives the same phase, however many times or in whatever order ticks arrive).
 *
 * Admin actions change the instants. Each action is written so that applying it twice changes
 * nothing the second time, and every change bumps the round's `version`, which the server checks
 * inside a database transaction so two admins acting at once change a round once.
 *
 *  - advance: ends the current submission or voting phase now. With steady pacing nothing else
 *    moves: every later phase keeps its scheduled time. With dynamic pacing everything after the
 *    ended phase moves earlier by the time saved, so later phases keep their full length and the
 *    next round opens as soon as this one is revealed.
 *  - extend:  moves the current phase's deadline to a later instant. Everything after it (the rest
 *    of this round and every later round) moves by the same amount, so phase lengths are kept and
 *    rounds never overlap.
 *
 * A round that has not opened yet (`scheduled`) only opens by the clock.
 */
import { DAY_MS } from './schedule';
import type { Pacing } from './league';
import type { RoundTimes } from './schedule';

export type RoundPhase = 'scheduled' | 'submission' | 'voting' | 'revealed';

export interface RoundState extends RoundTimes {
  /** Bumped on every change, for optimistic concurrency in the database. */
  version: number;
}

/** The longest a single extension may push a deadline, matching the longest allowed phase. */
export const MAX_EXTENSION_MS = 14 * DAY_MS;

export function phaseAt(round: RoundTimes, now: Date): RoundPhase {
  const t = now.getTime();
  if (t < Date.parse(round.submissionOpensAt)) return 'scheduled';
  if (t < Date.parse(round.submissionClosesAt)) return 'submission';
  if (t < Date.parse(round.votingClosesAt)) return 'voting';
  return 'revealed';
}

export type ActivePhase = 'submission' | 'voting';

export type RoundAction =
  /** `from` is the phase the admin was looking at, so a repeated click is recognised. */
  | { type: 'advance'; from: ActivePhase }
  /** `to` is the new deadline (an instant), so a repeated click asks for what is already true. */
  | { type: 'extend'; phase: ActivePhase; to: string };

export type ActionFailure =
  'no-such-round' | 'wrong-phase' | 'invalid-instant' | 'not-later' | 'too-long';

export type ActionResult =
  | {
      ok: true;
      /** False when nothing needed doing (a repeat of an action that already took effect). */
      changed: boolean;
      rounds: RoundState[];
      /** 1-based numbers of the rounds whose instants or version changed. */
      changedRounds: number[];
    }
  | { ok: false; reason: ActionFailure; message: string };

const MESSAGES: Record<ActionFailure, string> = {
  'no-such-round': 'That round does not exist.',
  'wrong-phase': 'That phase is not running, so it cannot be changed.',
  'invalid-instant': 'Choose a valid date and time.',
  'not-later': 'The new deadline must be later than the current one.',
  'too-long': 'A deadline can be extended by at most 14 days at a time.',
};
const fail = (reason: ActionFailure): ActionResult => ({
  ok: false,
  reason,
  message: MESSAGES[reason],
});

const PHASE_ORDER: RoundPhase[] = ['scheduled', 'submission', 'voting', 'revealed'];

/**
 * Applies an admin action to round number `index` (1-based) of the league's rounds, which must be
 * in order. Returns new round objects; the input is not modified. `pacing` only affects `advance`.
 */
export function applyRoundAction(
  rounds: readonly RoundState[],
  index: number,
  action: RoundAction,
  now: Date,
  pacing: Pacing = 'steady',
): ActionResult {
  const round = rounds[index - 1];
  if (!round) return fail('no-such-round');

  const phase = phaseAt(round, now);
  const nowIso = now.toISOString();
  const unchanged: ActionResult = {
    ok: true,
    changed: false,
    rounds: [...rounds],
    changedRounds: [],
  };

  if (action.type === 'advance') {
    const wanted = action.from;
    // The phase the admin saw has already ended (a repeat click, or the clock got there first).
    if (PHASE_ORDER.indexOf(phase) > PHASE_ORDER.indexOf(wanted)) return unchanged;
    if (phase !== wanted) return fail('wrong-phase');

    const next = rounds.map((r) => ({ ...r }));
    const target = next[index - 1] as RoundState;
    // The time saved: how much earlier the phase ends than planned. The phase is running, so
    // the deadline is still in the future and this is always positive.
    const saved =
      Date.parse(wanted === 'submission' ? target.submissionClosesAt : target.votingClosesAt) -
      now.getTime();
    if (wanted === 'submission') target.submissionClosesAt = nowIso;
    else target.votingClosesAt = nowIso;
    const changedRounds = [index];

    if (pacing === 'dynamic') {
      const earlier = (iso: string) => new Date(Date.parse(iso) - saved).toISOString();
      // The rest of this round (voting follows an ended submission phase, keeping its length)...
      if (wanted === 'submission') target.votingClosesAt = earlier(target.votingClosesAt);
      // ...and every later round, so each opens as soon as the one before it closes.
      for (let i = index; i < next.length; i++) {
        const later = next[i] as RoundState;
        later.submissionOpensAt = earlier(later.submissionOpensAt);
        later.submissionClosesAt = earlier(later.submissionClosesAt);
        later.votingClosesAt = earlier(later.votingClosesAt);
        later.version += 1;
        changedRounds.push(i + 1);
      }
    }
    target.version += 1;
    return { ok: true, changed: true, rounds: next, changedRounds };
  }

  // extend
  if (phase !== action.phase) return fail('wrong-phase');
  const to = Date.parse(action.to);
  if (Number.isNaN(to)) return fail('invalid-instant');
  const currentIso =
    action.phase === 'submission' ? round.submissionClosesAt : round.votingClosesAt;
  const current = Date.parse(currentIso);
  if (to === current) return unchanged; // already the deadline: a repeat of this action
  if (to < current) return fail('not-later');
  if (to - current > MAX_EXTENSION_MS) return fail('too-long');

  const delta = to - current;
  const shift = (iso: string) => new Date(Date.parse(iso) + delta).toISOString();
  const next = rounds.map((r) => ({ ...r }));
  const changedRounds: number[] = [];
  const first = next[index - 1] as RoundState;
  if (action.phase === 'submission') first.submissionClosesAt = shift(first.submissionClosesAt);
  first.votingClosesAt = shift(first.votingClosesAt);
  first.version += 1;
  changedRounds.push(index);
  for (let i = index; i < next.length; i++) {
    const later = next[i] as RoundState;
    later.submissionOpensAt = shift(later.submissionOpensAt);
    later.submissionClosesAt = shift(later.submissionClosesAt);
    later.votingClosesAt = shift(later.votingClosesAt);
    later.version += 1;
    changedRounds.push(i + 1);
  }
  return { ok: true, changed: true, rounds: next, changedRounds };
}
