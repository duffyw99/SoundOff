import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS, voterLimits, type BallotVotes } from '@soundoff/shared';
import { fakePlayer } from '../../player/fake';
import { setPlayerFactory } from '../../player/player';
import {
  fakeServer,
  leagueFixture,
  liveRound,
  meFixture,
  renderApp,
  reply,
  songFixture,
} from '../../testing';

const track = (n: number, mine = false) => ({
  id: `s_${String(n).padStart(16, 'b')}`,
  trackId: `vid${n}`,
  url: `https://www.youtube.com/watch?v=vid${n}`,
  title: `Song ${n}`,
  artist: `Artist ${n}`,
  durationSeconds: 200,
  thumbnailUrl: `https://i.ytimg.com/vi/vid${n}/mqdefault.jpg`,
  mine,
});
const id = (n: number) => track(n).id;

type Settings = Partial<typeof DEFAULT_LEAGUE_SETTINGS>;

interface Options {
  settings?: Settings;
  /** Song 2 is the voter's own. */
  tracks?: ReturnType<typeof track>[];
  ballot?: { status: 'draft' | 'final'; votes: BallotVotes } | null;
  canVote?: boolean;
  reason?: string | null;
  comments?: Record<string, string>;
  submit?: () => unknown;
  save?: () => unknown;
}

function setup(options: Options = {}) {
  setPlayerFactory(fakePlayer().factory);
  const settings = { ...DEFAULT_LEAGUE_SETTINGS, ...options.settings };
  const tracks = options.tracks ?? [track(1), track(2, true), track(3), track(4)];
  const votable = tracks.filter((t) => !t.mine).length;
  const canVote = options.canVote ?? true;
  const server = fakeServer({
    'GET /api/me': () => meFixture(),
    'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member', settings }),
    'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'voting')] },
    'GET /api/leagues/:id/rounds/:n/playlist': { phase: 'voting', tracks },
    'GET /api/leagues/:id/rounds/:n/songs': () => ({
      phase: 'voting',
      songs: tracks.map((t, i) =>
        songFixture(i + 1, { id: t.id, mine: t.mine, comment: options.comments?.[t.id] ?? null }),
      ),
    }),
    'GET /api/leagues/:id/rounds/:n/ballot': () => ({
      phase: 'voting',
      canVote,
      reason: options.reason ?? (canVote ? null : 'Only people who submitted a song can vote.'),
      limits: voterLimits(settings, votable),
      ballot: options.ballot
        ? {
            ...options.ballot,
            updatedAt: '2026-12-20T00:00:00.000Z',
            finalizedAt: options.ballot.status === 'final' ? '2026-12-20T00:00:00.000Z' : null,
          }
        : null,
    }),
    'PUT /api/leagues/:id/rounds/:n/ballot': () =>
      options.save?.() ?? { ballot: { status: 'draft', votes: {} }, unspentUp: 0, unspentDown: 0 },
    'POST /api/leagues/:id/rounds/:n/ballot/submit': () =>
      options.submit?.() ?? {
        ballot: { status: 'final', votes: {} },
        unspentUp: 0,
        unspentDown: 0,
      },
  });
  renderApp('/leagues/l1/rounds/1');
  return server;
}

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  setPlayerFactory();
  vi.unstubAllGlobals();
});

const ready = () => screen.findByRole('heading', { name: 'Your ballot' });
const more = (n: number) => screen.getByRole('button', { name: `More points for Song ${n}` });
const fewer = (n: number) => screen.getByRole('button', { name: `Fewer points for Song ${n}` });
const value = (n: number) => {
  const row = screen.getByRole('button', { name: `More points for Song ${n}` }).parentElement;
  return (row?.querySelector('.vote-value')?.textContent ?? '').replace(
    /^Your points for .*?: /,
    '',
  );
};
const submitButton = () => screen.getByRole('button', { name: 'Submit ballot' });
async function press(user: ReturnType<typeof userEvent.setup>, button: HTMLElement, times: number) {
  for (let i = 0; i < times; i++) await user.click(button);
}

describe('the ballot screen', () => {
  it('gives every song but your own plus and minus controls, and says why your own has none', async () => {
    setup();
    await ready();
    for (const n of [1, 3, 4]) {
      expect(more(n)).toBeInTheDocument();
      expect(fewer(n)).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /points for Song 2/ })).toBeNull();
    expect(screen.getByText('You cannot score your own song.')).toBeInTheDocument();
    expect(screen.getAllByText('Your pick')).toHaveLength(1);
    expect(screen.getByText(/Up points left/).textContent).toContain('10');
    expect(screen.queryByText(/Down points left/)).toBeNull();
  });

  it('starts with submit greyed out, and says how many points are still to spend', async () => {
    setup();
    await ready();
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(/Still to spend: 10 points up/)).toBeInTheDocument();
    expect(submitButton()).toHaveAccessibleDescription(/Still to spend: 10 points up/);
  });

  it('counts points as they are given, and stops at the cap and at the pool', async () => {
    const user = userEvent.setup();
    setup();
    await ready();
    await press(user, more(1), 3);
    expect(value(1)).toBe('+3');
    expect(screen.getByText(/Up points left/).textContent).toContain('7 of 10');
    expect(screen.getByText(/Still to spend: 7 points up/)).toBeInTheDocument();

    await press(user, more(1), 5);
    expect(value(1)).toBe('+5'); // the cap
    expect(more(1)).toBeDisabled();

    await press(user, more(3), 5);
    expect(value(3)).toBe('+5');
    // The pool is empty: nothing more can be given anywhere.
    expect(more(4)).toBeDisabled();
    expect(screen.getByText(/Up points left/).textContent).toContain('0 of 10');
    await user.click(fewer(1));
    expect(value(1)).toBe('+4');
    expect(more(4)).toBeEnabled();
  });

  it('without down points, minus cannot go below zero', async () => {
    setup();
    await ready();
    expect(fewer(1)).toBeDisabled();
  });

  it('enables submit once every point is spent', async () => {
    const user = userEvent.setup();
    setup();
    await ready();
    await press(user, more(1), 5);
    await press(user, more(3), 4);
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(/Still to spend: 1 point up\./)).toBeInTheDocument();
    await user.click(more(4));
    expect(submitButton()).toBeEnabled();
    expect(screen.getByText(/Every point is spent/)).toBeInTheDocument();
    await user.click(fewer(4));
    expect(submitButton()).toBeDisabled();
  });
});

describe('down points', () => {
  const down: Settings = { downvotesEnabled: true, downvotePool: 4, upvotePool: 10, perSongCap: 5 };

  it('shows both pools, and a song gets up or down points but never both', async () => {
    const user = userEvent.setup();
    setup({ settings: down });
    await ready();
    expect(screen.getByText(/Down points left/).textContent).toContain('4 of 4');
    await user.click(fewer(1));
    await user.click(fewer(1));
    expect(value(1)).toBe('−2');
    expect(screen.getByText(/Down points left/).textContent).toContain('2 of 4');
    // Plus takes the down points back before it gives any up points.
    await user.click(more(1));
    expect(value(1)).toBe('−1');
    await user.click(more(1));
    await user.click(more(1));
    expect(value(1)).toBe('+1');
    // And minus takes up points back before it gives any down points.
    await user.click(fewer(1));
    expect(value(1)).toBe('0');
  });

  it('asks for both pools to be spent', async () => {
    const user = userEvent.setup();
    setup({ settings: down });
    await ready();
    await press(user, more(1), 5);
    await press(user, more(3), 5);
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(/Still to spend: 4 points down\./)).toBeInTheDocument();
    await press(user, fewer(4), 4);
    expect(value(4)).toBe('−4');
    expect(submitButton()).toBeEnabled();
    expect(fewer(4)).toBeDisabled(); // the down pool is empty
  });
});

describe('comments and drafts', () => {
  it('opens a comment box on a song and sends the comment with the draft', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await user.click(screen.getAllByText('Comment', { selector: 'summary', exact: false })[0]!);
    await user.type(screen.getByLabelText('Your comment on Song 1'), 'what a tune');
    await user.click(more(1));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = server.calls.find((c) => c.method === 'PUT');
    expect(put?.body).toEqual({
      votes: { [id(1)]: { up: 1, down: 0, comment: 'what a tune' } },
    });
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
  });

  it('keeps a comment on a song with no points, and leaves untouched songs out', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await user.click(screen.getAllByText('Comment', { selector: 'summary', exact: false })[0]!);
    await user.type(screen.getByLabelText('Your comment on Song 1'), 'hmm');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      votes: { [id(1)]: { up: 0, down: 0, comment: 'hmm' } },
    });
  });

  it('saves the draft by itself a moment after the last change, once', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await press(user, more(1), 2);
    expect(screen.getByText('Not saved yet.')).toBeInTheDocument();
    expect(server.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'PUT')).toHaveLength(1), {
      timeout: 4000,
    });
    expect(server.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      votes: { [id(1)]: { up: 2, down: 0, comment: null } },
    });
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
    // Nothing more to save, so nothing more is sent.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    expect(server.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('says when a draft could not be saved, and keeps the votes on screen', async () => {
    const user = userEvent.setup();
    setup({ save: () => reply(500, { error: 'Something broke.' }) });
    await ready();
    await user.click(more(1));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Something broke.')).toBeInTheDocument();
    expect(value(1)).toBe('+1');
  });

  it('does not send songs that were touched and put back to nothing', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await user.click(more(1));
    await user.click(fewer(1));
    await user.click(more(3));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      votes: { [id(3)]: { up: 1, down: 0, comment: null } },
    });
  });

  it('keeps unsaved changes made while a save was in flight, and saves them next', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    // Make the save slow, so there is time to change something while it is out.
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') await new Promise((r) => setTimeout(r, 300));
      return real(input, init);
    });
    await user.click(more(1));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await user.click(more(3)); // while the first save is out
    await waitFor(() => expect(screen.getByText('Not saved yet.')).toBeInTheDocument(), {
      timeout: 3000,
    });
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'PUT')).toHaveLength(2), {
      timeout: 4000,
    });
    expect(server.calls.filter((c) => c.method === 'PUT')[1]?.body).toEqual({
      votes: {
        [id(1)]: { up: 1, down: 0, comment: null },
        [id(3)]: { up: 1, down: 0, comment: null },
      },
    });
  });

  it('comes back with the saved draft in place', async () => {
    setup({
      ballot: {
        status: 'draft',
        votes: {
          [id(1)]: { up: 3, down: 0, comment: 'back again' },
          [id(3)]: { up: 2, down: 0, comment: null },
        },
      },
    });
    await ready();
    expect(value(1)).toBe('+3');
    expect(value(3)).toBe('+2');
    expect(screen.getByLabelText('Your comment on Song 1')).toHaveValue('back again');
    expect(screen.getByText('(added)', { exact: false, selector: 'summary' })).toBeInTheDocument();
    expect(screen.getByText(/Up points left/).textContent).toContain('5 of 10');
    expect(screen.getByText('Draft saved.')).toBeInTheDocument();
  });

  it('shows other people’s comments where the server sends them', async () => {
    setup({ comments: { [id(3)]: 'play this loud' } });
    await ready();
    expect(await screen.findByText('“play this loud”')).toBeInTheDocument();
  });
});

describe('submitting', () => {
  async function spendAll(user: ReturnType<typeof userEvent.setup>) {
    await press(user, more(1), 5);
    await press(user, more(3), 5);
  }

  it('asks first, then sends the votes and locks the ballot', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await spendAll(user);
    await user.click(submitButton());
    expect(screen.getByText('Lock in your ballot?')).toBeInTheDocument();
    expect(server.calls.some((c) => c.path.endsWith('/ballot/submit'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Lock in ballot' }));
    expect(await screen.findByText(/Your ballot is submitted and locked/)).toBeInTheDocument();
    const post = server.calls.find((c) => c.path.endsWith('/ballot/submit'));
    expect(post?.body).toEqual({
      votes: {
        [id(1)]: { up: 5, down: 0, comment: null },
        [id(3)]: { up: 5, down: 0, comment: null },
      },
    });
    // Locked: no controls, no submit, and the points stay visible.
    expect(screen.queryByRole('button', { name: /points for Song/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit ballot' })).toBeNull();
    expect(screen.getAllByText('+5', { selector: 'strong' })).toHaveLength(2);
  });

  it('can be cancelled, and nothing is sent', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await spendAll(user);
    await user.click(submitButton());
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(submitButton()).toBeEnabled();
    expect(server.calls.some((c) => c.path.endsWith('/ballot/submit'))).toBe(false);
  });

  it('does not save the draft in the background while the confirmation is open', async () => {
    const user = userEvent.setup();
    const server = setup();
    await ready();
    await spendAll(user);
    await user.click(submitButton());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    expect(server.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('shows the server’s reason when it refuses, and stays editable', async () => {
    const user = userEvent.setup();
    setup({ submit: () => reply(409, { error: 'Voting for this round has closed.' }) });
    await ready();
    await spendAll(user);
    await user.click(submitButton());
    await user.click(screen.getByRole('button', { name: 'Lock in ballot' }));
    expect(await screen.findByText('Voting for this round has closed.')).toBeInTheDocument();
    expect(more(1)).toBeInTheDocument();
    expect(submitButton()).toBeEnabled();
  });

  it('says so when that was the last ballot and voting has ended', async () => {
    const user = userEvent.setup();
    const server = setup({
      submit: () => ({
        ballot: { status: 'final', votes: {} },
        unspentUp: 0,
        unspentDown: 0,
        votingClosed: true,
      }),
    });
    await ready();
    await spendAll(user);
    await user.click(submitButton());
    const before = server.calls.filter((c) => c.path.endsWith('/rounds')).length;
    await user.click(screen.getByRole('button', { name: 'Lock in ballot' }));
    expect(await screen.findByText(/Everyone has voted, so voting has ended/)).toBeInTheDocument();
    // The rounds are fetched again, so the page moves on with the server's phase.
    await waitFor(() =>
      expect(server.calls.filter((c) => c.path.endsWith('/rounds')).length).toBeGreaterThan(before),
    );
  });
});

describe('when you cannot vote', () => {
  it('shows an already locked ballot read-only', async () => {
    setup({
      ballot: {
        status: 'final',
        votes: {
          [id(1)]: { up: 5, down: 0, comment: 'mine to keep' },
          [id(3)]: { up: 5, down: 0, comment: null },
        },
      },
    });
    await ready();
    expect(screen.getByText(/Your ballot is submitted and locked/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /points for Song/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit ballot' })).toBeNull();
    expect(screen.getByText(/Your comment: “mine to keep”/)).toBeInTheDocument();
  });

  it('tells a member who submitted nothing why, while they can still listen', async () => {
    setup({ canVote: false, ballot: null });
    await ready();
    expect(screen.getByText('Only people who submitted a song can vote.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /points for Song/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit ballot' })).toBeNull();
    expect(screen.queryByText(/Up points left/)).toBeNull();
    expect(screen.getAllByRole('button', { name: /Song \d/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Listen' })).toBeInTheDocument();
  });

  it('lets someone with nothing to score submit an empty ballot', async () => {
    const user = userEvent.setup();
    setup({ tracks: [track(1, true)] });
    await ready();
    expect(screen.getByText('There is nothing here for you to score.')).toBeInTheDocument();
    expect(submitButton()).toBeEnabled();
    await user.click(submitButton());
    expect(screen.getByText('Lock in your ballot?')).toBeInTheDocument();
  });

  it('offers another try when the ballot cannot be loaded', async () => {
    setPlayerFactory(fakePlayer().factory);
    fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member' }),
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'voting')] },
      'GET /api/leagues/:id/rounds/:n/playlist': { phase: 'voting', tracks: [track(1)] },
      'GET /api/leagues/:id/rounds/:n/songs': { phase: 'voting', songs: [] },
      'GET /api/leagues/:id/rounds/:n/ballot': () => reply(500, { error: 'Ballot trouble.' }),
    });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText('Ballot trouble.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

it('pins the controls and the points left together, under the player', async () => {
  setup();
  await ready();
  const dock = document.querySelector('.player-dock') as HTMLElement;
  expect(within(dock).getByText(/Up points left/)).toBeInTheDocument();
  expect(within(dock).getByRole('button', { name: /Next song/ })).toBeInTheDocument();
  expect(document.querySelector('.player-frame')).not.toBeNull();
});

describe('when no song can take more points', () => {
  const small: Settings = {
    downvotesEnabled: true,
    downvotePool: 1,
    upvotePool: 10,
    perSongCap: 5,
  };
  const three = [track(1), track(2, true), track(3)];

  it('lets you submit with a down point left over once both songs are at the cap', async () => {
    const user = userEvent.setup();
    setup({ settings: small, tracks: three });
    await ready();
    await press(user, more(1), 5);
    expect(submitButton()).toBeDisabled();
    await press(user, more(3), 4);
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(/Still to spend: 1 point up and 1 point down\./)).toBeInTheDocument();
    await user.click(more(3));
    expect(submitButton()).toBeEnabled();
    expect(screen.getByText(/No song can take more points/)).toBeInTheDocument();
    expect(screen.getByText(/1 point left over/)).toBeInTheDocument();
  });

  it('lets you submit when the points that remain cannot go on any song', async () => {
    const user = userEvent.setup();
    setup({ settings: small, tracks: three });
    await ready();
    // The down point on one song and the cap on the other: five up points cannot be placed.
    await user.click(fewer(1));
    await press(user, more(3), 5);
    expect(submitButton()).toBeEnabled();
    expect(screen.getByText(/5 points left over/)).toBeInTheDocument();
  });
});
