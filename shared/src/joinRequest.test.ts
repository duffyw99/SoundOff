import { describe, expect, it } from 'vitest';
import {
  JOIN_REQUEST_TTL_DAYS,
  isJoinRequestExpired,
  joinRequestExpiresAt,
  type JoinRequestStatus,
} from './index';

const DAY = 24 * 60 * 60 * 1000;
const created = new Date('2026-12-10T12:00:00.000Z');

describe('join request expiry', () => {
  it('lasts 30 days', () => {
    expect(JOIN_REQUEST_TTL_DAYS).toBe(30);
    expect(joinRequestExpiresAt(created).toISOString()).toBe('2027-01-09T12:00:00.000Z');
  });

  const pending = (expiresAt = joinRequestExpiresAt(created).toISOString()) => ({
    status: 'pending' as JoinRequestStatus,
    expiresAt,
  });

  it('is not expired before the 30 days are up', () => {
    expect(isJoinRequestExpired(pending(), new Date(created.getTime() + 29 * DAY))).toBe(false);
    expect(isJoinRequestExpired(pending(), new Date(created.getTime() + 30 * DAY - 1))).toBe(false);
  });

  it('is expired from the exact moment the 30 days are up', () => {
    expect(isJoinRequestExpired(pending(), new Date(created.getTime() + 30 * DAY))).toBe(true);
    expect(isJoinRequestExpired(pending(), new Date(created.getTime() + 90 * DAY))).toBe(true);
  });

  it.each<JoinRequestStatus>(['approved', 'blocked'])('never expires a %s request', (status) => {
    const request = { status, expiresAt: joinRequestExpiresAt(created).toISOString() };
    expect(isJoinRequestExpired(request, new Date(created.getTime() + 1000 * DAY))).toBe(false);
  });
});
