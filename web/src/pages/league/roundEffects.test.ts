import { describe, expect, it } from 'vitest';
import type { RoundView } from '@soundoff/shared';
import { formatDateTime } from '../../format';
import { describeAdvance, describeExtend } from './roundEffects';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2027-03-01T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

/** Three rounds back to back: 3 days to submit and 4 to vote, starting at T0. */
const rounds: RoundView[] = [0, 1, 2].map((i) => ({
  index: i + 1,
  phase: 'scheduled',
  submissionOpensAt: iso(T0 + i * 7 * DAY),
  submissionClosesAt: iso(T0 + i * 7 * DAY + 3 * DAY),
  votingClosesAt: iso(T0 + i * 7 * DAY + 7 * DAY),
  version: 1,
  theme: null,
  canEditTheme: false,
}));
const fmt = (ms: number, now: Date) => formatDateTime(iso(ms), now);

const duringSubmission = new Date(T0 + DAY); // 2 days left
const duringVoting = new Date(T0 + 5 * DAY); // 2 days left

function lines(effect: ReturnType<typeof describeAdvance>): string[] {
  if (effect.ok !== true) throw new Error('expected an effect');
  return effect.lines;
}

describe('ending submissions early', () => {
  it('steady: voting runs longer, and nothing else moves', () => {
    const e = describeAdvance(rounds, 1, 'submission', 'steady', duringSubmission);
    expect(e.ok === true && e.headline).toBe('End submissions for round 1 now?');
    expect(lines(e)).toEqual([
      `Songs can no longer be submitted. Voting opens now and closes ${fmt(T0 + 7 * DAY, duringSubmission)}.`,
      'Voting runs 6 days, 2 days longer than the 4 days planned.',
      `Nothing else moves. Round 2 still opens ${fmt(T0 + 7 * DAY, duringSubmission)}.`,
    ]);
    expect(e.ok === true && e.footnote).toBe('This cannot be undone.');
  });

  it('dynamic: voting keeps its length and every later round moves earlier', () => {
    const e = describeAdvance(rounds, 1, 'submission', 'dynamic', duringSubmission);
    expect(lines(e)).toEqual([
      `Songs can no longer be submitted. Voting opens now and closes ${fmt(T0 + 5 * DAY, duringSubmission)}.`,
      'Voting keeps its full length of 4 days.',
      'Rounds 2 to 3 move earlier by 2 days.',
      `Round 2 opens ${fmt(T0 + 5 * DAY, duringSubmission)} instead of ${fmt(T0 + 7 * DAY, duringSubmission)}.`,
      `The last round closes ${fmt(T0 + 19 * DAY, duringSubmission)} instead of ${fmt(T0 + 21 * DAY, duringSubmission)}.`,
    ]);
  });

  it('names a single later round without a range', () => {
    const two = rounds.slice(0, 2);
    const e = describeAdvance(two, 1, 'submission', 'dynamic', duringSubmission);
    expect(lines(e)[2]).toBe('Round 2 move earlier by 2 days.');
  });
});

describe('ending voting early', () => {
  it('steady: later rounds keep their dates', () => {
    const e = describeAdvance(rounds, 1, 'voting', 'steady', duringVoting);
    expect(lines(e)).toEqual([
      'Voting closes now and round 1 moves on to its reveal.',
      `Nothing else moves. Round 2 still opens ${fmt(T0 + 7 * DAY, duringVoting)}.`,
    ]);
  });

  it('dynamic: the next round opens now and the rest follow', () => {
    const e = describeAdvance(rounds, 1, 'voting', 'dynamic', duringVoting);
    expect(lines(e).slice(1)).toEqual([
      'Rounds 2 to 3 move earlier by 2 days.',
      `Round 2 opens ${fmt(T0 + 5 * DAY, duringVoting)} instead of ${fmt(T0 + 7 * DAY, duringVoting)}.`,
      `The last round closes ${fmt(T0 + 19 * DAY, duringVoting)} instead of ${fmt(T0 + 21 * DAY, duringVoting)}.`,
    ]);
  });

  it('in the last round, says nothing else is affected', () => {
    const now = new Date(T0 + 19 * DAY); // round 3 voting
    const e = describeAdvance(rounds, 3, 'voting', 'dynamic', now);
    expect(lines(e)[1]).toBe('This is the last round, so no other round is affected.');
  });
});

describe('advance that cannot or need not happen', () => {
  it('refuses a phase that is not running', () => {
    const e = describeAdvance(rounds, 1, 'voting', 'steady', duringSubmission);
    expect(e).toEqual({
      ok: false,
      message: 'That phase is not running, so it cannot be changed.',
    });
  });
  it('says so when the phase has already ended', () => {
    const e = describeAdvance(rounds, 1, 'submission', 'steady', duringVoting);
    expect(e).toEqual({ ok: 'nothing', message: 'That phase has already ended.' });
  });
  it('refuses a round that does not exist', () => {
    expect(describeAdvance(rounds, 9, 'submission', 'steady', duringSubmission).ok).toBe(false);
  });
});

describe('extending a deadline', () => {
  it('submissions: pushes voting and every later round back by the same amount', () => {
    const to = new Date(T0 + 4 * DAY);
    const e = describeExtend(rounds, 1, 'submission', to, duringSubmission);
    expect(e.ok === true && e.headline).toBe('Extend submissions for round 1?');
    expect(lines(e)).toEqual([
      `Submissions close ${fmt(T0 + 4 * DAY, duringSubmission)} instead of ${fmt(T0 + 3 * DAY, duringSubmission)}, 1 day longer.`,
      `Voting is pushed back by the same amount and closes ${fmt(T0 + 8 * DAY, duringSubmission)}.`,
      'Rounds 2 to 3 move later by 1 day.',
      `Round 2 opens ${fmt(T0 + 8 * DAY, duringSubmission)} instead of ${fmt(T0 + 7 * DAY, duringSubmission)}.`,
      `The last round closes ${fmt(T0 + 22 * DAY, duringSubmission)} instead of ${fmt(T0 + 21 * DAY, duringSubmission)}.`,
    ]);
    expect(e.ok === true && e.footnote).toMatch(/cannot be made shorter/);
  });

  it('voting: only the later rounds move', () => {
    const to = new Date(T0 + 7 * DAY + 12 * 60 * 60 * 1000);
    const e = describeExtend(rounds, 1, 'voting', to, duringVoting);
    expect(lines(e)).toEqual([
      `Voting close ${fmt(T0 + 7.5 * DAY, duringVoting)} instead of ${fmt(T0 + 7 * DAY, duringVoting)}, 12 hours longer.`,
      'Rounds 2 to 3 move later by 12 hours.',
      `Round 2 opens ${fmt(T0 + 7.5 * DAY, duringVoting)} instead of ${fmt(T0 + 7 * DAY, duringVoting)}.`,
      `The last round closes ${fmt(T0 + 21.5 * DAY, duringVoting)} instead of ${fmt(T0 + 21 * DAY, duringVoting)}.`,
    ]);
  });

  it('in the last round, nothing else moves', () => {
    const now = new Date(T0 + 19 * DAY);
    const e = describeExtend(rounds, 3, 'voting', new Date(T0 + 22 * DAY), now);
    expect(lines(e)[1]).toBe('This is the last round, so no other round is affected.');
  });

  it('explains why a deadline cannot be used', () => {
    const current = new Date(T0 + 3 * DAY);
    expect(
      describeExtend(rounds, 1, 'submission', new Date(T0 + 2.5 * DAY), duringSubmission),
    ).toEqual({
      ok: false,
      message: 'The new deadline must be later than the current one.',
    });
    expect(
      describeExtend(
        rounds,
        1,
        'submission',
        new Date(current.getTime() + 15 * DAY),
        duringSubmission,
      ),
    ).toEqual({
      ok: false,
      message: 'A deadline can be extended by at most 14 days at a time.',
    });
    expect(describeExtend(rounds, 1, 'submission', new Date('nope'), duringSubmission)).toEqual({
      ok: false,
      message: 'Choose a valid date and time.',
    });
    expect(describeExtend(rounds, 1, 'submission', current, duringSubmission)).toEqual({
      ok: 'nothing',
      message: 'That is already the deadline.',
    });
  });
});
