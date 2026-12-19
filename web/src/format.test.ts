import { describe, expect, it } from 'vitest';
import { endsSoon, timeAgo, timeLeft } from './format';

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
