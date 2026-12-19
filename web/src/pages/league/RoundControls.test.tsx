import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS } from '@soundoff/shared';
import { toLocalInput } from '../../format';
import {
  fakeServer,
  leagueFixture,
  meFixture,
  liveRound,
  renderApp,
  reply,
  roundFixture,
} from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const DAY = 24 * 60 * 60 * 1000;

const league = (pacing: 'steady' | 'dynamic') =>
  leagueFixture({ launched: true, settings: { ...DEFAULT_LEAGUE_SETTINGS, pacing } });

const list = (...rounds: unknown[]): Record<string, unknown> => ({
  launched: true,
  startsAt: '2099-03-01T18:00:00.000Z',
  rounds,
});

const base = (pacing: 'steady' | 'dynamic', rounds: Record<string, unknown> | undefined) => ({
  'GET /api/me': () => meFixture(),
  'GET /api/leagues/:id': league(pacing),
  'GET /api/leagues/:id/requests': [],
  'GET /api/leagues/:id/rounds': rounds ?? {},
});

const running = () => list(liveRound(1, 'submission'), roundFixture(2), roundFixture(3));

/** Makes every POST answer after `ms`, so a second click can arrive while the first is in flight. */
function slowPosts(ms: number) {
  const inner = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') await new Promise((r) => setTimeout(r, ms));
    return inner(input, init);
  });
}

describe('which rounds get controls', () => {
  it('offers them only for a round that is collecting songs or voting', async () => {
    fakeServer(
      base(
        'steady',
        list(
          liveRound(1, 'revealed'),
          liveRound(2, 'voting'),
          liveRound(3, 'submission'),
          liveRound(4, 'scheduled'),
        ),
      ),
    );
    renderApp('/leagues/l1/rounds');
    await screen.findByText('Round 4');
    expect(screen.getAllByRole('button', { name: /End (voting|submissions) now/ })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'End voting now for round 2' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'End submissions now for round 3' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Extend deadline/ })).toHaveLength(2);
  });
});

describe('ending a phase early', () => {
  it('says what will happen before anything is sent, differently for steady and dynamic', async () => {
    const steady = fakeServer(base('steady', running()));
    const first = renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    const panel = screen.getByRole('group', { name: 'End submissions for round 1 now?' });
    expect(within(panel).getByText(/Voting runs .* longer than the 4 days planned/)).toBeVisible();
    expect(within(panel).getByText(/Nothing else moves/)).toBeVisible();
    expect(within(panel).getByText('This cannot be undone.')).toBeVisible();
    expect(steady.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    first.unmount();

    fakeServer(base('dynamic', running()));
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    const dynamic = screen.getByRole('group', { name: 'End submissions for round 1 now?' });
    expect(within(dynamic).getByText('Voting keeps its full length of 4 days.')).toBeVisible();
    expect(within(dynamic).getByText(/Rounds 2 to 3 move earlier by/)).toBeVisible();
    expect(within(dynamic).queryByText(/Nothing else moves/)).toBeNull();
  });

  it('sends the phase being ended, updates the list and says what happened', async () => {
    const after = list(liveRound(1, 'voting'), roundFixture(2), roundFixture(3));
    let current: unknown = running();
    const { calls } = fakeServer({
      ...base('steady', undefined),
      'GET /api/leagues/:id/rounds': () => current,
      'POST /api/leagues/:id/rounds/:index/advance': () => {
        current = after;
        return after;
      },
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    await userEvent.click(screen.getByRole('button', { name: 'End submissions now' }));

    expect(await screen.findByText('Round 1: submissions ended.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      path: '/api/leagues/l1/rounds/1/advance',
      body: { from: 'submission' },
    });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByRole('button', { name: 'End voting now for round 1' })).toBeInTheDocument();
  });

  it('sends only one request when the confirm button is double-clicked', async () => {
    const { calls } = fakeServer({
      ...base('steady', running()),
      'POST /api/leagues/:id/rounds/:index/advance': () =>
        list(liveRound(1, 'voting'), roundFixture(2), roundFixture(3)),
    });
    slowPosts(50);
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    await userEvent.dblClick(screen.getByRole('button', { name: 'End submissions now' }));
    await screen.findByText('Round 1: submissions ended.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('sends only one request even when two clicks land in the same instant', async () => {
    const { calls } = fakeServer({
      ...base('steady', running()),
      'POST /api/leagues/:id/rounds/:index/advance': () =>
        list(liveRound(1, 'voting'), roundFixture(2), roundFixture(3)),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    const confirm = screen.getByRole('button', { name: 'End submissions now' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByText('Round 1: submissions ended.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('cancelling sends nothing and returns focus to the button that was used', async () => {
    const { calls } = fakeServer(base('steady', running()));
    renderApp('/leagues/l1/rounds');
    const trigger = await screen.findByRole('button', { name: /End submissions now/ });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(screen.queryByRole('group')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /End submissions now/ })).toHaveFocus(),
    );
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('when the round has already moved on, says so, reloads, and does not retry', async () => {
    let gets = 0;
    const { calls } = fakeServer({
      ...base('steady', undefined),
      'GET /api/leagues/:id/rounds': () => {
        gets += 1;
        return gets === 1 ? running() : list(liveRound(1, 'voting'), roundFixture(2));
      },
      'POST /api/leagues/:id/rounds/:index/advance': () =>
        reply(409, { error: 'That round is not collecting songs.' }),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    await userEvent.click(screen.getByRole('button', { name: 'End submissions now' }));
    expect(await screen.findByText('That round is not collecting songs.')).toBeInTheDocument();
    await screen.findByRole('button', { name: 'End voting now for round 1' });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('shows other failures inside the panel and keeps it open', async () => {
    fakeServer({
      ...base('steady', running()),
      'POST /api/leagues/:id/rounds/:index/advance': () =>
        reply(500, { error: 'Something went wrong.' }),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /End submissions now/ }));
    await userEvent.click(screen.getByRole('button', { name: 'End submissions now' }));
    const panel = await screen.findByRole('group');
    expect(await within(panel).findByText('Something went wrong.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'End submissions now' })).toBeEnabled();
  });
});

describe('extending a deadline', () => {
  const setDeadline = (date: Date) =>
    fireEvent.change(screen.getByLabelText('New deadline'), {
      target: { value: toLocalInput(date) },
    });

  it('starts one day later, shows the effect on following rounds, and sends the new deadline', async () => {
    const extended = list(liveRound(1, 'submission'), roundFixture(2), roundFixture(3));
    const { calls } = fakeServer({
      ...base('steady', running()),
      'POST /api/leagues/:id/rounds/:index/extend': () => extended,
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /Extend deadline/ }));
    const panel = screen.getByRole('group', { name: 'Extend submissions for round 1?' });
    expect(within(panel).getByText(/Submissions close .* 1 day longer\./)).toBeVisible();
    expect(within(panel).getByText(/Rounds 2 to 3 move later by 1 day\./)).toBeVisible();
    expect(within(panel).getByLabelText('New deadline')).toHaveFocus();

    const target = new Date(Date.now() + 4 * DAY);
    setDeadline(target);
    await userEvent.click(within(panel).getByRole('button', { name: 'Extend deadline' }));
    expect(await screen.findByText('Round 1: submissions extended.')).toBeInTheDocument();

    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      path: '/api/leagues/l1/rounds/1/extend',
      body: { phase: 'submission' },
    });
    const sent = Date.parse((posts[0]!.body as { to: string }).to);
    expect(Math.abs(sent - target.getTime())).toBeLessThan(60_000);
  });

  it('extends voting when voting is what is running', async () => {
    const { calls } = fakeServer({
      ...base('steady', list(liveRound(1, 'voting'), roundFixture(2))),
      'POST /api/leagues/:id/rounds/:index/extend': () => list(liveRound(1, 'voting')),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /Extend deadline/ }));
    await userEvent.click(
      within(screen.getByRole('group')).getByRole('button', { name: 'Extend deadline' }),
    );
    await screen.findByText('Round 1: voting extended.');
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ phase: 'voting' });
  });

  it('will not confirm a deadline that is not later, and says why', async () => {
    const { calls } = fakeServer(base('steady', running()));
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /Extend deadline/ }));
    const confirm = within(screen.getByRole('group')).getByRole('button', {
      name: 'Extend deadline',
    });

    setDeadline(new Date(Date.now() + 1 * DAY)); // earlier than the 2 days the fixture has left
    expect(
      await screen.findByText('The new deadline must be later than the current one.'),
    ).toBeVisible();
    expect(confirm).toBeDisabled();

    setDeadline(new Date(Date.now() + 30 * DAY));
    expect(
      await screen.findByText('A deadline can be extended by at most 14 days at a time.'),
    ).toBeVisible();
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByLabelText('New deadline'), { target: { value: '' } });
    expect(await screen.findByText('Choose a valid date and time.')).toBeVisible();
    expect(confirm).toBeDisabled();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('sends one request when the extend button is double-clicked', async () => {
    const { calls } = fakeServer({
      ...base('steady', running()),
      'POST /api/leagues/:id/rounds/:index/extend': () => running(),
    });
    slowPosts(50);
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: /Extend deadline/ }));
    await userEvent.dblClick(
      within(screen.getByRole('group')).getByRole('button', { name: 'Extend deadline' }),
    );
    await screen.findByText('Round 1: submissions extended.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});
