import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, leagueFixture, meFixture, renderApp } from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

function setup(
  initial = [{ userId: 'u1', displayName: 'Sam', createdAt: inDays(-1), expiresAt: inDays(29) }],
) {
  let pending = [...initial];
  let blocked: Array<{ userId: string; displayName: string }> = [];
  const server = fakeServer({
    'GET /api/me': () => meFixture(),
    'GET /api/leagues/:id': leagueFixture(),
    'GET /api/leagues/:id/requests': () => pending,
    'GET /api/leagues/:id/blocked': () => blocked,
    'POST /api/leagues/:id/requests/:uid/approve': ({ params }) => {
      pending = pending.filter((p) => p.userId !== params.uid);
      return { ok: true };
    },
    'POST /api/leagues/:id/requests/:uid/block': ({ params }) => {
      const hit = pending.find((p) => p.userId === params.uid);
      pending = pending.filter((p) => p.userId !== params.uid);
      if (hit) blocked.push(hit);
      return { ok: true };
    },
    'POST /api/leagues/:id/blocked/:uid/unblock': ({ params }) => {
      blocked = blocked.filter((b) => b.userId !== params.uid);
      return { ok: true };
    },
  });
  return server;
}

describe('Requests', () => {
  it('shows who is waiting and how long is left', async () => {
    setup();
    renderApp('/leagues/l1/requests');
    expect(await screen.findByText('Sam')).toBeInTheDocument();
    expect(screen.getByText('29 days left')).toBeInTheDocument();
  });

  it('marks requests that are about to expire', async () => {
    setup([{ userId: 'u1', displayName: 'Sam', createdAt: inDays(-28), expiresAt: inDays(2) }]);
    renderApp('/leagues/l1/requests');
    expect(await screen.findByText('2 days left')).toHaveClass('soon');
  });

  it('approves with one click and the request leaves the list', async () => {
    const { calls } = setup();
    renderApp('/leagues/l1/requests');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve Sam' }));
    await waitFor(() => expect(screen.getByText(/No one is waiting/)).toBeInTheDocument());
    expect(calls.some((c) => c.path.endsWith('/requests/u1/approve'))).toBe(true);
    expect(calls.some((c) => c.path.endsWith('/block'))).toBe(false);
  });

  it('asks before blocking, and cancelling blocks nobody', async () => {
    const { calls } = setup();
    renderApp('/leagues/l1/requests');
    await userEvent.click(await screen.findByRole('button', { name: /^Block Sam/ }));
    expect(screen.getByText(/will not be able to ask again from this browser/)).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/block'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Keep waiting' }));
    expect(screen.getByRole('button', { name: 'Approve Sam' })).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/block'))).toBe(false);
  });

  it('blocks after confirming, lists them as blocked, and can unblock', async () => {
    setup();
    renderApp('/leagues/l1/requests');
    await userEvent.click(await screen.findByRole('button', { name: /^Block Sam/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Block Sam' }));
    await waitFor(() => expect(screen.getByText('Blocked (1)')).toBeInTheDocument());
    await userEvent.click(screen.getByText('Blocked (1)'));
    const list = screen.getByText('Blocked (1)').closest('details') as HTMLElement;
    await userEvent.click(within(list).getByRole('button', { name: 'Unblock Sam' }));
    await waitFor(() => expect(screen.getByText('Blocked (0)')).toBeInTheDocument());
  });

  it('shows the error when a decision fails', async () => {
    const server = fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/requests': [
        { userId: 'u1', displayName: 'Sam', createdAt: inDays(-1), expiresAt: inDays(29) },
      ],
      'GET /api/leagues/:id/blocked': [],
      'POST /api/leagues/:id/requests/:uid/approve': () => ({
        status: 409,
        body: { error: 'That request was already decided.' },
      }),
    });
    renderApp('/leagues/l1/requests');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve Sam' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already decided');
    expect(server.calls.length).toBeGreaterThan(0);
  });

  it('sends non-admins to the league overview', async () => {
    fakeServer({
      'GET /api/me': () =>
        meFixture({ leagues: [{ id: 'l1', name: 'Friday Picks', role: 'member' }] }),
      'GET /api/leagues/:id': leagueFixture({ role: 'member', inviteToken: undefined }),
    });
    renderApp('/leagues/l1/requests');
    expect(await screen.findByRole('heading', { name: 'Friday Picks' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Requests/ })).not.toBeInTheDocument();
  });
});
