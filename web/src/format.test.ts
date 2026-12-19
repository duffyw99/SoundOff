import { describe, expect, it } from 'vitest';
import {
  endsSoon,
  formatDateTime,
  suggestedStart,
  timeAgo,
  timeLeft,
  toLocalInput,
  formatSpan,
} from './format';

const now = new Date('2026-12-19T12:00:00Z');
const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
const H = 3_600_000;
const D = 24 * H;

describe('timeAgo', () => {
  it('reads naturally', () => {
    expect(timeAgo(at(-10_000), now)).toBe('just now');
    expect(timeAgo(at(-60_000), now)).toBe('1 minute ago');
    expect(timeAgo(at(-5 * H), now)).toBe('5 hours ago');
    expect(timeAgo(at(-3 * D), now)).toBe('3 days ago');
  });
});

describe('timeLeft', () => {
  it('rounds to days, then hours', () => {
    expect(timeLeft(at(29.6 * D), now)).toBe('30 days left');
    expect(timeLeft(at(D), now)).toBe('1 day left');
    expect(timeLeft(at(5 * H), now)).toBe('5 hours left');
    expect(timeLeft(at(10 * 60_000), now)).toBe('less than an hour left');
    expect(timeLeft(at(0), now)).toBe('expired');
    expect(timeLeft(at(-H), now)).toBe('expired');
  });
});

describe('endsSoon', () => {
  it('is true within three days, not after, and not once expired', () => {
    expect(endsSoon(at(2 * D), now)).toBe(true);
    expect(endsSoon(at(5 * H), now)).toBe(true);
    expect(endsSoon(at(10 * D), now)).toBe(false);
    expect(endsSoon(at(-H), now)).toBe(false);
  });
});

describe('toLocalInput', () => {
  it('writes local time the way a date-and-time field expects, with zero padding', () => {
    expect(toLocalInput(new Date(2027, 0, 5, 7, 3))).toBe('2027-01-05T07:03');
    expect(toLocalInput(new Date(2027, 11, 31, 23, 59))).toBe('2027-12-31T23:59');
  });

  it('round-trips through the Date parser as local time', () => {
    const date = new Date(2027, 5, 15, 18, 30);
    expect(new Date(toLocalInput(date)).getTime()).toBe(date.getTime());
  });
});

describe('suggestedStart', () => {
  it('is tomorrow at 6 PM local time', () => {
    const suggestion = new Date(suggestedStart(new Date(2027, 2, 9, 22, 15)));
    expect([suggestion.getFullYear(), suggestion.getMonth(), suggestion.getDate()]).toEqual([
      2027, 2, 10,
    ]);
    expect([suggestion.getHours(), suggestion.getMinutes()]).toEqual([18, 0]);
  });

  it('crosses a month end', () => {
    expect(suggestedStart(new Date(2027, 0, 31, 9, 0))).toBe('2027-02-01T18:00');
  });
});

describe('formatDateTime', () => {
  it('adds the year only for other years', () => {
    const current = new Date(2027, 5, 1);
    const same = formatDateTime(new Date(2027, 6, 4, 18, 0).toISOString(), current);
    const other = formatDateTime(new Date(2028, 6, 4, 18, 0).toISOString(), current);
    expect(same).not.toContain('2027');
    expect(other).toContain('2028');
  });
});

describe('formatSpan', () => {
  const m = 60 * 1000;
  it('keeps the two largest units that matter', () => {
    expect(formatSpan(30 * 1000)).toBe('less than a minute');
    expect(formatSpan(12 * m)).toBe('12 minutes');
    expect(formatSpan(1 * m)).toBe('1 minute');
    expect(formatSpan(60 * m)).toBe('1 hour');
    expect(formatSpan(310 * m)).toBe('5 hours 10 minutes');
    expect(formatSpan(24 * 60 * m)).toBe('1 day');
    expect(formatSpan((2 * 24 * 60 + 3 * 60 + 40) * m)).toBe('2 days 3 hours');
  });
});
