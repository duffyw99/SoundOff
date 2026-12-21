import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, leagueFixture, meFixture, renderApp, reply } from '../../testing';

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

describe('Delete league', () => {
  const server = (extra = {}) =>
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'DELETE /api/leagues/:id': { ok: true },
      ...extra,
    });

  it('needs the league name typed, then deletes once and goes home', async () => {
    const { calls } = server();
    renderApp('/leagues/l1/settings');
    await userEvent.click(await screen.findByRole('button', { name: /Delete league/ }));
    const confirm = screen.getByRole('button', { name: 'Delete this league for good' });
    expect(confirm).toBeDisabled();
    const field = screen.getByLabelText('Type Friday Picks to confirm');
    expect(field).toHaveFocus();
    await userEvent.type(field, 'friday picks');
    expect(confirm).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, 'Friday Picks');
    expect(confirm).toBeEnabled();
    await userEvent.dblClick(confirm);
    await waitFor(() => expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument());
    const deletes = calls.filter((c) => c.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ path: '/api/leagues/l1', body: { name: 'Friday Picks' } });
  });

  it('can be backed out of without sending anything', async () => {
    const { calls } = server();
    renderApp('/leagues/l1/settings');
    const trigger = await screen.findByRole('button', { name: /Delete league/ });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Delete league/ })).toHaveFocus(),
    );
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('shows the server’s reason and stays open when deleting fails', async () => {
    server({
      'DELETE /api/leagues/:id': () => reply(403, { error: 'Only league admins can do that.' }),
    });
    renderApp('/leagues/l1/settings');
    await userEvent.click(await screen.findByRole('button', { name: /Delete league/ }));
    await userEvent.type(screen.getByLabelText(/to confirm/), 'Friday Picks');
    await userEvent.click(screen.getByRole('button', { name: 'Delete this league for good' }));
    expect(await screen.findByText('Only league admins can do that.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete this league for good' })).toBeEnabled();
  });
});
