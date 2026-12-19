import { describe, expect, it } from 'vitest';
import { DAY_MS, generateSchedule } from './index';

const now = new Date('2026-12-19T12:00:00Z');
const settings = { rounds: 4, submissionDays: 3, votingDays: 4 };

function rounds(start: Date, s = settings) {
  const result = generateSchedule(start, s, now);
  if (!result.ok) throw new Error(result.message);
  return result.rounds;
}

describe('generateSchedule', () => {
  it('makes one entry per round, numbered from 1', () => {
    const r = rounds(new Date('2026-12-21T14:00:00Z'));
    expect(r.map((x) => x.index)).toEqual([1, 2, 3, 4]);
  });

  it('lays rounds out back to back with the configured phase lengths', () => {
    const r = rounds(new Date('2026-12-21T14:00:00Z'));
    expect(r[0]).toEqual({
      index: 1,
      submissionOpensAt: '2026-12-21T14:00:00.000Z',
      submissionClosesAt: '2026-12-24T14:00:00.000Z',
      votingClosesAt: '2026-12-28T14:00:00.000Z',
    });
    for (let i = 1; i < r.length; i++) {
      expect(r[i]?.submissionOpensAt).toBe(r[i - 1]?.votingClosesAt); // no gap, no overlap
    }
    for (const round of r) {
      expect(Date.parse(round.submissionClosesAt) - Date.parse(round.submissionOpensAt)).toBe(
        3 * DAY_MS,
      );
      expect(Date.parse(round.votingClosesAt) - Date.parse(round.submissionClosesAt)).toBe(
        4 * DAY_MS,
      );
    }
  });

  it('keeps phases exactly 24 hours per day across a daylight saving change', () => {
    // US clocks move forward on 2027-03-14. Instants are unaffected, so lengths stay exact.
    const long = { rounds: 6, submissionDays: 3, votingDays: 4 };
    const r = generateSchedule(
      new Date('2027-03-01T15:00:00Z'),
      long,
      new Date('2027-02-01T00:00:00Z'),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      const spans = r.rounds.flatMap((x) => [
        Date.parse(x.submissionClosesAt) - Date.parse(x.submissionOpensAt),
        Date.parse(x.votingClosesAt) - Date.parse(x.submissionClosesAt),
      ]);
      expect(new Set(spans)).toEqual(new Set([3 * DAY_MS, 4 * DAY_MS]));
    }
  });

  it('handles the shortest and longest phases and the most rounds', () => {
    expect(
      rounds(new Date('2026-12-21T00:00:00Z'), { rounds: 1, submissionDays: 1, votingDays: 1 }),
    ).toHaveLength(1);
    const big = rounds(new Date('2026-12-21T00:00:00Z'), {
      rounds: 100,
      submissionDays: 14,
      votingDays: 14,
    });
    expect(big).toHaveLength(100);
    expect(Date.parse(big[99]?.votingClosesAt ?? '') - Date.parse('2026-12-21T00:00:00Z')).toBe(
      100 * 28 * DAY_MS,
    );
  });

  it('gives the same answer for the same input', () => {
    const start = new Date('2026-12-21T14:00:00Z');
    expect(rounds(start)).toEqual(rounds(start));
  });

  it('refuses a start in the past, but allows a start a moment ago', () => {
    const past = generateSchedule(new Date('2026-12-19T11:00:00Z'), settings, now);
    expect(past).toMatchObject({ ok: false, reason: 'start-in-past' });
    const justNow = generateSchedule(new Date('2026-12-19T11:59:30Z'), settings, now);
    expect(justNow.ok).toBe(true);
  });

  it('refuses an invalid start or invalid settings', () => {
    expect(generateSchedule(new Date('nope'), settings, now)).toMatchObject({
      reason: 'invalid-start',
    });
    for (const bad of [
      { ...settings, rounds: 0 },
      { ...settings, rounds: 101 },
      { ...settings, submissionDays: 0 },
      { ...settings, votingDays: 15 },
      { ...settings, votingDays: 2.5 },
    ]) {
      expect(generateSchedule(new Date('2026-12-21T00:00:00Z'), bad, now)).toMatchObject({
        reason: 'invalid-settings',
      });
    }
  });
});
