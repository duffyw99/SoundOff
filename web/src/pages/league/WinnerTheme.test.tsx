import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_PRESETS } from '@soundoff/shared';
import { fakeServer, leagueFixture, liveRound, meFixture, renderApp, reply } from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const base = {
  'GET /api/me': () => meFixture({ leagues: [{ id: 'l1', name: 'Friday Picks', role: 'member' }] }),
  'GET /api/leagues/:id/requests': [],
  'GET /api/leagues/:id': leagueFixture({
    launched: true,
    role: 'member',
    settings: { themeStyle: 'kingOfTheHill', rounds: 5 },
  }),
};

/** Round 1 revealed, round 2 open, round 3 not yet: the winner of round 1 may choose round 3. */
function world(over: Record<string, unknown> = {}) {
  let three: Record<string, unknown> = {
    ...liveRound(3, 'scheduled', { theme: null, canEditTheme: true, winnerMayEditTheme: true }),
    ...over,
  };
  const server = fakeServer({
    ...base,
    'GET /api/leagues/:id/rounds': () => ({
      launched: true,
      rounds: [liveRound(1, 'revealed'), liveRound(2, 'submission'), three],
    }),
    'PATCH /api/leagues/:id/rounds/:index/theme': ({ body }) => {
      three = { ...three, theme: body, themeSetBy: 'winner' };
      return {
        launched: true,
        rounds: [liveRound(1, 'revealed'), liveRound(2, 'submission'), three],
      };
    },
    'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
  });
  return server;
}

describe('the winner chooses the next theme', () => {
  it('is told on the league home, with a way to choose', async () => {
    world();
    renderApp('/leagues/l1');
    expect(
      await screen.findByRole('heading', {
        name: 'You won round 1: choose the theme for round 3',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nobody sees it until the round opens/)).toBeInTheDocument();
    expect(screen.getByText(/a theme from the preset library is used/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Choose the theme for round 3' }),
    ).toBeInTheDocument();
    // The round is not open, but it is a link now, so the winner can reach it.
    expect(screen.getByRole('link', { name: 'Round 3' })).toBeInTheDocument();
  });

  it('is told on the round page too', async () => {
    world();
    renderApp('/leagues/l1/rounds/3');
    expect(
      await screen.findByRole('heading', {
        name: 'You won round 1: choose the theme for round 3',
      }),
    ).toBeInTheDocument();
  });

  it('opens the editor with presets, saves as the winner, and then offers to change it', async () => {
    const preset = THEME_PRESETS[0]!;
    const { calls } = world();
    renderApp('/leagues/l1/rounds/3');
    await userEvent.click(await screen.findByRole('button', { name: /Choose the theme/ }));
    expect(screen.getByLabelText('Title')).toHaveFocus();
    await userEvent.selectOptions(screen.getByLabelText('Start from a preset'), preset.id);
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));

    expect(await screen.findByText('Theme saved.')).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.path).toBe('/api/leagues/l1/rounds/3/theme');
    expect(patch?.body).toEqual({ title: preset.title, description: preset.description });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Change the theme for round 3' })).toHaveFocus(),
    );
    expect(screen.getByText(new RegExp(`Your theme is “${preset.title}”`))).toBeInTheDocument();
  });

  it('can be closed without saving', async () => {
    const { calls } = world();
    renderApp('/leagues/l1/rounds/3');
    await userEvent.click(await screen.findByRole('button', { name: /Choose the theme/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('says so when the window has closed while the editor was open', async () => {
    let gone = false;
    fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': () => ({
        launched: true,
        rounds: [
          liveRound(1, 'revealed'),
          liveRound(2, 'submission'),
          gone
            ? liveRound(3, 'submission', { theme: { title: 'Auto', description: '' } })
            : liveRound(3, 'scheduled', {
                theme: null,
                canEditTheme: true,
                winnerMayEditTheme: true,
              }),
        ],
      }),
      'PATCH /api/leagues/:id/rounds/:index/theme': () => {
        gone = true;
        return reply(409, { error: 'That round has already opened.' });
      },
      'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
    });
    renderApp('/leagues/l1/rounds/3');
    await userEvent.click(await screen.findByRole('button', { name: /Choose the theme/ }));
    await userEvent.type(screen.getByLabelText('Title'), 'Too late');
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));
    // The reason is shown first; the screen then reloads and the prompt is gone.
    expect(await screen.findByText(/already opened/)).toBeInTheDocument();
    await waitFor(
      () =>
        expect(screen.queryByRole('heading', { name: /You won round 1/ })).not.toBeInTheDocument(),
      { timeout: 4000 },
    );
  });
});

describe('everyone else', () => {
  it('sees no prompt, and no link to a round that has not opened', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': {
        launched: true,
        rounds: [liveRound(1, 'revealed'), liveRound(2, 'submission'), liveRound(3, 'scheduled')],
      },
      'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
    });
    renderApp('/leagues/l1');
    await screen.findByText('All rounds');
    expect(screen.queryByText(/You won round/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Round 3' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /theme/i })).not.toBeInTheDocument();
  });

  it('an admin who can edit every round is not told they won rounds they did not', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture({
        launched: true,
        role: 'admin',
        settings: { themeStyle: 'kingOfTheHill', rounds: 5 },
      }),
      'GET /api/leagues/:id/rounds': {
        launched: true,
        rounds: [
          liveRound(1, 'revealed'),
          liveRound(2, 'submission'),
          liveRound(3, 'scheduled', { theme: null, canEditTheme: true }),
          liveRound(4, 'scheduled', { theme: null, canEditTheme: true }),
        ],
      },
      'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
    });
    renderApp('/leagues/l1');
    await screen.findByText('All rounds');
    expect(screen.queryByText(/You won round/)).not.toBeInTheDocument();
  });

  it('an admin who is also the winner is told they won, not only that they may edit', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture({
        launched: true,
        role: 'admin',
        settings: { themeStyle: 'kingOfTheHill', rounds: 5 },
      }),
      'GET /api/leagues/:id/rounds': {
        launched: true,
        rounds: [
          liveRound(1, 'revealed'),
          liveRound(2, 'submission'),
          liveRound(3, 'scheduled', { theme: null, canEditTheme: true, winnerMayEditTheme: true }),
        ],
      },
      'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
    });
    renderApp('/leagues/l1');
    const prompt = await screen.findByRole('heading', { name: /You won round 1/ });
    expect(
      within(prompt.closest('section') as HTMLElement).getByRole('button'),
    ).toBeInTheDocument();
  });
});
