import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fakeServer,
  leagueFixture,
  liveRound,
  meFixture,
  renderApp,
  songFixture,
} from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const base = {
  'GET /api/me': () => meFixture(),
  'GET /api/leagues/:id/requests': [],
};
const launchedLeague = (role = 'member') => leagueFixture({ launched: true, role });
const rounds = (...phases: Array<Parameters<typeof liveRound>[1]>) => ({
  launched: true,
  rounds: phases.map((p, i) => liveRound(i + 1, p)),
});
const mine = (count: number, limit = 1) => ({
  limit,
  submissions: Array.from({ length: count }, (_, i) => songFixture(i + 1)),
});

describe('league overview', () => {
  it('tells a member that the league has not started, and an admin how to launch it', async () => {
    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture({ role: 'member' }) });
    renderApp('/leagues/l1');
    expect(await screen.findByText(/An admin still needs to launch it/)).toBeInTheDocument();

    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture() });
    renderApp('/leagues/l1');
    expect(await screen.findByRole('link', { name: 'Launch the league' })).toHaveAttribute(
      'href',
      '/leagues/l1/rounds',
    );
  });

  it('asks a player who has not submitted to pick a song, and links to the round', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('revealed', 'submission', 'scheduled'),
      'GET /api/leagues/:id/rounds/:index/submissions/mine': mine(0),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByText('Pick your song.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Round 2/ })).toBeInTheDocument();
    expect(screen.getAllByText('Theme 2')).toHaveLength(2); // the current round, and the list
    expect(screen.getByRole('link', { name: 'Submit a song' })).toHaveAttribute(
      'href',
      '/leagues/l1/rounds/2',
    );
  });

  it('tells a player who has submitted that their song is in', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('submission'),
      'GET /api/leagues/:id/rounds/:index/submissions/mine': mine(1),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByText(/Your song is in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your song' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Submit a song' })).not.toBeInTheDocument();
  });

  it('with several songs allowed, keeps asking until the limit is reached', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('submission'),
      'GET /api/leagues/:id/rounds/:index/submissions/mine': mine(1, 2),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByRole('link', { name: 'Submit a song' })).toBeInTheDocument();
  });

  it('shows the next opening before the league starts, without the theme', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('scheduled', 'scheduled'),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByText(/Round 1 opens/)).toBeInTheDocument();
    expect(screen.queryByText(/Theme 1/)).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('submissions'))).toBe(false);
  });

  it('while voting, says submissions are closed, and does not look up songs', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('voting'),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByText(/Submissions are closed/)).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('submissions'))).toBe(false);
  });

  it('says so when every round is finished', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('revealed', 'revealed'),
    });
    renderApp('/leagues/l1');
    expect(await screen.findByText('That was the last round.')).toBeInTheDocument();
  });

  it('lists every round, linking only the ones that have opened', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launchedLeague(),
      'GET /api/leagues/:id/rounds': rounds('revealed', 'submission', 'scheduled'),
      'GET /api/leagues/:id/rounds/:index/submissions/mine': mine(0),
    });
    renderApp('/leagues/l1');
    await screen.findByRole('heading', { name: 'All rounds' });
    const links = screen
      .getAllByRole('link', { name: /^Round \d$/ })
      .map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/leagues/l1/rounds/1', '/leagues/l1/rounds/2']);
    expect(screen.getByText('Theme 1')).toBeInTheDocument();
  });
});
