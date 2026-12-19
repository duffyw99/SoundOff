import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, leagueFixture, meFixture, renderApp } from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const base = {
  'GET /api/me': () => meFixture(),
  'GET /api/leagues/:id/requests': [],
};

describe('Invite', () => {
  it('shows the link and a message that contains it', async () => {
    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture() });
    renderApp('/leagues/l1/invite');
    const link = await screen.findByLabelText('Invite link');
    expect((link as HTMLInputElement).value).toContain('/join/' + 'T'.repeat(32));
    expect((screen.getByLabelText(/Edit it if you like/) as HTMLTextAreaElement).value).toContain(
      'Friday Picks',
    );
  });

  it('asks before replacing the link', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'POST /api/leagues/:id/invite/regenerate': { inviteToken: 'N'.repeat(32) },
    });
    renderApp('/leagues/l1/invite');
    await userEvent.click(await screen.findByRole('button', { name: /Make a new link/ }));
    expect(calls.some((c) => c.path.includes('regenerate'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Make new link' }));
    await waitFor(() => expect(calls.some((c) => c.path.includes('regenerate'))).toBe(true));
  });

  it('offers to turn the link on when it is off', async () => {
    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture({ inviteToken: null }) });
    renderApp('/leagues/l1/invite');
    expect(await screen.findByText(/turned off/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn on invite link' })).toBeInTheDocument();
  });
});

describe('Settings', () => {
  it('shows problems next to the fields and sends nothing', async () => {
    const { calls } = fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture() });
    renderApp('/leagues/l1/settings');
    const rounds = await screen.findByLabelText('Rounds');
    await userEvent.clear(rounds);
    await userEvent.type(rounds, '500');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/whole number from 1 to 100/)).toBeInTheDocument();
    expect(rounds).toHaveAttribute('aria-invalid', 'true');
    expect(rounds).toHaveFocus();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('saves valid settings', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'PATCH /api/leagues/:id': ({ body }) => leagueFixture(body as Record<string, unknown>),
    });
    renderApp('/leagues/l1/settings');
    const rounds = await screen.findByLabelText('Rounds');
    await userEvent.clear(rounds);
    await userEvent.type(rounds, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH');
    expect((patch?.body as { settings: { rounds: number } }).settings.rounds).toBe(12);
  });
});
