import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, meFixture, renderApp, reply } from '../testing';

afterEach(() => vi.unstubAllGlobals());
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

describe('Home', () => {
  it('signed out: explains how to get in', async () => {
    fakeServer({ 'GET /api/me': () => reply(401, { error: 'Not signed in.' }) });
    renderApp('/');
    expect(await screen.findByText('You are not signed in')).toBeInTheDocument();
  });

  it('shows leagues, a waiting badge, and requests without ever saying blocked', async () => {
    fakeServer({
      'GET /api/me': () =>
        meFixture({
          requests: [
            {
              leagueId: 'a',
              leagueName: 'Alpha',
              status: 'pending',
              createdAt: inDays(-1),
              expiresAt: inDays(29),
            },
            {
              leagueId: 'b',
              leagueName: 'Beta',
              status: 'declined',
              createdAt: inDays(-1),
              expiresAt: inDays(29),
            },
            {
              leagueId: 'c',
              leagueName: 'Gamma',
              status: 'expired',
              createdAt: inDays(-31),
              expiresAt: inDays(-1),
            },
          ],
        }),
    });
    const { container } = renderApp('/');
    expect(await screen.findByRole('link', { name: 'Friday Picks' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '2 waiting' })).toHaveAttribute(
      'href',
      '/leagues/l1/requests',
    );
    expect(screen.getByText(/Waiting for approval/)).toBeInTheDocument();
    expect(screen.getByText('Not approved')).toBeInTheDocument();
    expect(screen.getByText(/Expired/)).toBeInTheDocument();
    expect(container.textContent?.toLowerCase()).not.toContain('blocked');
  });

  it('hides "create a league" when not allowed', async () => {
    fakeServer({ 'GET /api/me': () => meFixture({ canCreateLeagues: false }) });
    renderApp('/');
    await screen.findByRole('link', { name: 'Friday Picks' });
    expect(screen.queryByRole('link', { name: 'Create a league' })).not.toBeInTheDocument();
  });
});

describe('Setup', () => {
  it('explains a wrong code and a repeat setup', async () => {
    let status = 401;
    fakeServer({
      'GET /api/me': () => reply(401, { error: 'Not signed in.' }),
      'POST /api/setup': () => reply(status, { error: 'That setup code is not correct.' }),
    });
    renderApp('/setup');
    await userEvent.type(await screen.findByLabelText('Setup code'), 'nope');
    await userEvent.type(screen.getByLabelText('Your name'), 'Dana');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not correct');
    status = 409;
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/already been done/)).toBeInTheDocument();
  });

  it('keeps the setup code hidden', async () => {
    fakeServer({ 'GET /api/me': () => reply(401, { error: 'x' }) });
    renderApp('/setup');
    expect(await screen.findByLabelText('Setup code')).toHaveAttribute('type', 'password');
  });
});

describe('Recover', () => {
  it('waits for a click before signing in', async () => {
    const { calls } = fakeServer({
      'GET /api/me': () => reply(401, { error: 'x' }),
      'POST /api/recover': { user: { id: 'u', displayName: 'Dana' } },
    });
    renderApp('/recover/' + 'R'.repeat(32));
    await screen.findByRole('button', { name: 'Sign in' });
    expect(calls.some((c) => c.path === '/api/recover')).toBe(false);
  });
});
