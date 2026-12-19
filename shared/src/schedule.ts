/**
 * The round schedule (FR-3.1, FR-3.2). When an admin launches a league, every round is laid out
 * back to back from the start instant: a round's submission phase runs `submissionDays`, its voting
 * phase runs `votingDays`, and the next round opens the moment this round's voting closes.
 *
 * All times are instants (ISO 8601 strings in UTC). A "day" here is exactly 24 hours, so daylight
 * saving changes never make a phase longer or shorter than the league promised. The web app shows
 * the instants in each person's local time.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** A league cannot be launched with a start date further ahead than this (likely a typo). */
export const MAX_START_AHEAD_MS = 366 * DAY_MS;

/** The three instants that define a round. Every phase is worked out from these and the clock. */
export interface RoundTimes {
  submissionOpensAt: string;
  submissionClosesAt: string;
  votingClosesAt: string;
}

export interface ScheduledRound extends RoundTimes {
  /** 1-based round number. */
  index: number;
}

export interface ScheduleInput {
  rounds: number;
  submissionDays: number;
  votingDays: number;
}

export type ScheduleResult =
  | { ok: true; rounds: ScheduledRound[] }
  | { ok: false; reason: 'invalid-start' | 'start-in-past' | 'invalid-settings'; message: string };

const isWholeDays = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;

/**
 * Lays out every round from `start`. A start in the past is refused (with a small allowance for
 * the time it takes to press the button), so a league cannot be launched with deadlines already gone.
 */
export function generateSchedule(
  start: Date,
  settings: ScheduleInput,
  now: Date,
  graceMs = 60_000,
): ScheduleResult {
  if (Number.isNaN(start.getTime())) {
    return { ok: false, reason: 'invalid-start', message: 'Choose a valid start date and time.' };
  }
  if (
    !isWholeDays(settings.rounds, 100) ||
    !isWholeDays(settings.submissionDays, 14) ||
    !isWholeDays(settings.votingDays, 14)
  ) {
    return {
      ok: false,
      reason: 'invalid-settings',
      message: 'The league settings do not describe a valid schedule.',
    };
  }
  if (start.getTime() < now.getTime() - graceMs) {
    return { ok: false, reason: 'start-in-past', message: 'The start time has already passed.' };
  }

  const rounds: ScheduledRound[] = [];
  let opens = start.getTime();
  for (let index = 1; index <= settings.rounds; index++) {
    const submissionClosesAt = opens + settings.submissionDays * DAY_MS;
    const votingClosesAt = submissionClosesAt + settings.votingDays * DAY_MS;
    rounds.push({
      index,
      submissionOpensAt: new Date(opens).toISOString(),
      submissionClosesAt: new Date(submissionClosesAt).toISOString(),
      votingClosesAt: new Date(votingClosesAt).toISOString(),
    });
    opens = votingClosesAt; // back to back
  }
  return { ok: true, rounds };
}
