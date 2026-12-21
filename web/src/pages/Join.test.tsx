import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, meFixture, renderApp, reply } from '../testing';

afterEach(() => vi.unstubAllGlobals());
const TOKEN = 'a'.repeat(32);

describe('Join', () => {
  it('explains a bad link', async () => {
    fakeServer({
      'GET /api/me': () => reply(401, { error: 'Not signed in.' }),
      'GET /api/invites/:t': () => reply(404, { error: 'This invite link is not valid.' }),
    });
    renderApp(`/join/${TOKEN}`);
    expect(await screen.findByText('This invite link does not work')).toBeInTheDocument();
  });

  it('new person: asks for a name, then forces saving the recovery link', async () => {
    const { calls } = fakeServer({
      'GET /api/me': () => reply(401, { error: 'Not signed in.' }),
      'GET /api/invites/:t': { leagueName: 'Friday Picks' },
      'POST /api/invites/:t/requests': () => ({
        status: 'pending',
        leagueName: 'Friday Picks',
        recoveryToken: 'R'.repeat(32),
      }),
    });
    renderApp(`/join/${TOKEN}`);
    await userEvent.type(await screen.findByLabelText('Your name'), 'Sam');
    await userEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(
      await screen.findByRole('heading', { name: 'Save your recovery link' }),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ displayName: 'Sam' });
    const next = screen.getByRole('button', { name: 'Continue' });
    expect(next).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(next);
    expect(await screen.findByText(/waiting for an admin/)).toBeInTheDocument();
  });

  it('someone already signed in is not asked for a name again, and sends none', async () => {
    const { calls } = fakeServer({
      'GET /api/me': () => meFixture({ leagues: [] }),
      'GET /api/invites/:t': { leagueName: 'Second League' },
      'POST /api/invites/:t/requests': { status: 'pending', leagueName: 'Second League' },
    });
    renderApp(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(await screen.findByText(/waiting for an admin/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({});
  });

  it('never says blocked', async () => {
    fakeServer({
      'GET /api/me': () => meFixture({ isOwner: false, canCreateLeagues: false, leagues: [] }),
      'GET /api/invites/:t': { leagueName: 'Friday Picks' },
      'POST /api/invites/:t/requests': { status: 'declined', leagueName: 'Friday Picks' },
    });
    const { container } = renderApp(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByRole('heading', { name: 'Not approved' })).toBeInTheDocument();
    expect(container.textContent?.toLowerCase()).not.toContain('blocked');
  });

  it('an existing member can open the league', async () => {
    fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/invites/:t': { leagueName: 'Friday Picks' },
      'POST /api/invites/:t/requests': {
        status: 'member',
        leagueName: 'Friday Picks',
        leagueId: 'l1',
      },
    });
    renderApp(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByRole('button', { name: 'Open league' })).toBeInTheDocument();
  });
});
