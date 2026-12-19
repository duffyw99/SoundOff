import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, leagueFixture, meFixture, renderApp } from '../../testing';
import { memberPermissions } from './Members';

afterEach(() => vi.unstubAllGlobals());

describe('memberPermissions', () => {
  const t = (role: 'owner' | 'admin' | 'member') => ({ userId: 'other', role });
  it('lets the owner manage everyone but themselves', () => {
    expect(memberPermissions('owner', 'me', t('admin'))).toEqual({
      canRemove: true,
      canChangeRole: true,
      canLeave: false,
    });
    expect(memberPermissions('owner', 'me', { userId: 'me', role: 'owner' })).toEqual({
      canRemove: false,
      canChangeRole: false,
      canLeave: false,
    });
  });
  it('lets admins remove members only', () => {
    expect(memberPermissions('admin', 'me', t('member'))).toMatchObject({
      canRemove: true,
      canChangeRole: false,
    });
    expect(memberPermissions('admin', 'me', t('admin'))).toMatchObject({ canRemove: false });
    expect(memberPermissions('admin', 'me', t('owner'))).toMatchObject({ canRemove: false });
  });
  it('lets members only leave', () => {
    expect(memberPermissions('member', 'me', t('member'))).toEqual({
      canRemove: false,
      canChangeRole: false,
      canLeave: false,
    });
    expect(memberPermissions('member', 'me', { userId: 'me', role: 'member' }).canLeave).toBe(true);
  });
});

describe('Members', () => {
  it('removes and blocks when the box is ticked', async () => {
    const { calls } = fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/requests': [],
      'GET /api/leagues/:id/members': [
        { userId: 'u-owner', displayName: 'Dana', role: 'owner', joinedAt: '2026-12-01T00:00:00Z' },
        { userId: 'u1', displayName: 'Sam', role: 'member', joinedAt: '2026-12-02T00:00:00Z' },
      ],
      'DELETE /api/leagues/:id/members/:uid': { ok: true },
    });
    renderApp('/leagues/l1/members');
    await userEvent.click(await screen.findByRole('button', { name: /Remove Sam/ }));
    await userEvent.click(screen.getByLabelText(/Also block them/));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Sam' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/members/u1?block=true')),
      ).toBe(true),
    );
  });

  it('only the owner sees promote buttons', async () => {
    fakeServer({
      'GET /api/me': () => meFixture({ user: { id: 'u-admin', displayName: 'Ari' } }),
      'GET /api/leagues/:id': leagueFixture({ role: 'admin' }),
      'GET /api/leagues/:id/requests': [],
      'GET /api/leagues/:id/members': [
        { userId: 'u-owner', displayName: 'Dana', role: 'owner', joinedAt: '2026-12-01T00:00:00Z' },
        { userId: 'u-admin', displayName: 'Ari', role: 'admin', joinedAt: '2026-12-01T00:00:00Z' },
        { userId: 'u1', displayName: 'Sam', role: 'member', joinedAt: '2026-12-02T00:00:00Z' },
      ],
    });
    renderApp('/leagues/l1/members');
    expect(await screen.findByRole('button', { name: /Remove Sam/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Make admin/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove Dana/ })).not.toBeInTheDocument();
  });
});
