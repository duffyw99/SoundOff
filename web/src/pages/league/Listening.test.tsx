import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const track = (n: number, over: Record<string, unknown> = {}) => ({
  id: `s_${String(n).padStart(16, 'b')}`,
  trackId: `vid${n}`,
  url: `https://www.youtube.com/watch?v=vid${n}`,
  title: `Song ${n}`,
  artist: `Artist ${n}`,
  durationSeconds: 60 + n,
  thumbnailUrl: `https://i.ytimg.com/vi/vid${n}/mqdefault.jpg`,
  mine: false,
  ...over,
});

function setup(
  options: {
    tracks?: ReturnType<typeof track>[];
    phase?: 'voting' | 'revealed';
    player?: ReturnType<typeof fakePlayer>;
    playlist?: unknown;
  } = {},
) {
  const player = options.player ?? fakePlayer();
  setPlayerFactory(player.factory);
  const phase = options.phase ?? 'voting';
  const server = fakeServer({
    'GET /api/me': () => meFixture(),
    'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member' }),
    'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, phase)] },
    'GET /api/leagues/:id/rounds/:n/songs': () => ({
      phase,
      songs: [songFixture(1, { mine: false })],
    }),
    'GET /api/leagues/:id/rounds/:n/playlist': () =>
      options.playlist ?? { phase, tracks: options.tracks ?? [track(1), track(2), track(3)] },
  });
  const view = renderApp('/leagues/l1/rounds/1');
  return { player, server, view };
}

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  setPlayerFactory();
  vi.unstubAllGlobals();
});

const ready = async (player: ReturnType<typeof fakePlayer>) => {
  await screen.findByRole('heading', { name: 'Listen' });
  await waitFor(() => expect(player.made).toHaveLength(1));
  await waitFor(() => expect(screen.queryByText('Loading the player…')).toBeNull());
};
const list = () => screen.getByRole('list', { name: 'Songs in playing order' });
const titles = () =>
  within(list())
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');

describe('the listening screen', () => {
  it('shows the player and the songs in the order the server gave, with title, artist and length only', async () => {
    const { player } = setup({
      tracks: [track(3), track(1, { mine: true }), track(2)],
    });
    await ready(player);
    const rows = titles();
    expect(rows[0]).toContain('1. Song 3');
    expect(rows[0]).toContain('Artist 3 · 1:03');
    expect(rows[1]).toContain('2. Song 1');
    expect(rows[1]).toContain('Your pick');
    expect(rows[2]).toContain('3. Song 2');
    expect(list().textContent).not.toMatch(/Channel|“/);
    // The first song is loaded, ready for someone to press play.
    expect(player.last.options.videoId).toBe('vid3');
    expect(player.last.options.startSeconds).toBe(0);
    expect(screen.getByText('Song 1 of 3')).toBeInTheDocument();
  });

  it('keeps the player in view: it is never hidden, resized to nothing, or taken out of the page', async () => {
    const { player } = setup();
    await ready(player);
    const frame = player.last.host.parentElement as HTMLElement;
    expect(frame).toHaveClass('player-frame');
    expect(frame.closest('[hidden], [aria-hidden="true"]')).toBeNull();
    expect(frame.style.display).toBe('');
    expect(frame.style.height).toBe('');
    expect(frame).toBeInTheDocument();
  });

  it('moves to the next and previous song, and stops at the ends', async () => {
    const user = userEvent.setup();
    const { player } = setup();
    await ready(player);
    const previous = screen.getByRole('button', { name: 'Previous song' });
    const next = screen.getByRole('button', { name: 'Next song' });
    expect(previous).toBeDisabled();
    await user.click(next);
    expect(player.last.play).toHaveBeenLastCalledWith('vid2');
    expect(screen.getByText('Song 2 of 3')).toBeInTheDocument();
    await user.click(next);
    expect(player.last.play).toHaveBeenLastCalledWith('vid3');
    expect(next).toBeDisabled();
    await user.click(previous);
    expect(player.last.play).toHaveBeenLastCalledWith('vid2');
  });

  it('jumps to a song when its row is tapped, and marks the current one', async () => {
    const user = userEvent.setup();
    const { player } = setup();
    await ready(player);
    await user.click(within(list()).getByRole('button', { name: /3\. Song 3/ }));
    expect(player.last.play).toHaveBeenLastCalledWith('vid3');
    expect(within(list()).getByRole('button', { name: /3\. Song 3/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(within(list()).getByRole('button', { name: /1\. Song 1/ })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('plays the next song when one ends, and stops after the last', async () => {
    const { player } = setup();
    await ready(player);
    act(() => player.last.options.onState(0));
    expect(player.last.play).toHaveBeenLastCalledWith('vid2');
    act(() => player.last.options.onState(0));
    expect(player.last.play).toHaveBeenLastCalledWith('vid3');
    const calls = player.last.play.mock.calls.length;
    act(() => player.last.options.onState(0));
    expect(player.last.play.mock.calls).toHaveLength(calls);
    // Other states (playing, paused) change nothing.
    act(() => player.last.options.onState(1));
    expect(player.last.play.mock.calls).toHaveLength(calls);
  });
});

describe('a song that will not play', () => {
  it('is skipped with a notice saying why and a link to open it on YouTube', async () => {
    const { player } = setup();
    await ready(player);
    act(() => player.last.options.onError(150));
    expect(player.last.play).toHaveBeenLastCalledWith('vid2');
    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('“Song 1” could not be played.');
    expect(notice).toHaveTextContent('does not allow it to play outside YouTube');
    expect(notice).toHaveTextContent('Skipped to the next song.');
    const link = within(notice).getByRole('link', { name: /Open on YouTube/ });
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=vid1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    // The row keeps the link, so it can still be opened later.
    const row = within(list()).getAllByRole('listitem')[0] as HTMLElement;
    expect(row).toHaveTextContent('Could not play.');
    expect(within(row).getByRole('link', { name: /Open on YouTube/ })).toBeInTheDocument();
  });

  it.each([
    [100, /removed or made private/],
    [101, /does not allow it to play outside YouTube/],
    [2, /not valid/],
    [5, /could not be played in your browser/],
    [999, /could not be played\./],
  ])('explains error %i', async (code, message) => {
    const { player } = setup();
    await ready(player);
    act(() => player.last.options.onError(code));
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('keeps skipping while the next ones fail too, and ends on the last without looping', async () => {
    const { player } = setup();
    await ready(player);
    act(() => player.last.options.onError(100));
    act(() => player.last.options.onError(100));
    expect(player.last.play).toHaveBeenLastCalledWith('vid3');
    const calls = player.last.play.mock.calls.length;
    act(() => player.last.options.onError(100));
    expect(player.last.play.mock.calls).toHaveLength(calls);
    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('“Song 3” could not be played.');
    expect(notice).not.toHaveTextContent('Skipped to the next song.');
    for (const li of within(list()).getAllByRole('listitem')) {
      expect(li).toHaveTextContent('Could not play.');
    }
  });

  it('goes away when the next song plays', async () => {
    const user = userEvent.setup();
    const { player } = setup();
    await ready(player);
    act(() => player.last.options.onError(101));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next song' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('when the player cannot be loaded', () => {
  it('says so and offers every song on YouTube instead', async () => {
    const player = fakePlayer({ failToLoad: true });
    setup({ player });
    await screen.findByText(/The player could not be loaded/);
    const rows = within(list()).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const [i, row] of rows.entries()) {
      expect(within(row).getByRole('link', { name: /Open on YouTube/ })).toHaveAttribute(
        'href',
        `https://www.youtube.com/watch?v=vid${i + 1}`,
      );
    }
    expect(screen.queryByText('Loading the player…')).toBeNull();
    // Nothing is left behind where the player would have been.
    expect(document.querySelector('.player-frame')).toBeNull();
  });
});

describe('remembering where you were', () => {
  it('goes back to the song and the second after leaving and returning in the same session', async () => {
    const user = userEvent.setup();
    const first = setup();
    await ready(first.player);
    await user.click(screen.getByRole('button', { name: 'Next song' }));
    first.player.last.setSeconds(42.7);
    first.view.unmount();
    expect(first.player.last.destroy).toHaveBeenCalled();

    const again = setup();
    await ready(again.player);
    expect(again.player.last.options.videoId).toBe('vid2');
    expect(again.player.last.options.startSeconds).toBeCloseTo(42.7);
    expect(screen.getByText('Song 2 of 3')).toBeInTheDocument();
  });

  it('starts at the top when the remembered song is no longer in the list', async () => {
    window.sessionStorage.setItem(
      'soundoff:player:l1:1',
      JSON.stringify({ trackId: 'gone', seconds: 30 }),
    );
    const { player } = setup();
    await ready(player);
    expect(player.last.options.videoId).toBe('vid1');
    expect(player.last.options.startSeconds).toBe(0);
  });

  it('ignores a damaged memory', async () => {
    window.sessionStorage.setItem('soundoff:player:l1:1', '{not json');
    const { player } = setup();
    await ready(player);
    expect(player.last.options.videoId).toBe('vid1');
  });

  it('still works when the browser will not store anything', async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { player } = setup();
    await ready(player);
    await user.click(screen.getByRole('button', { name: 'Next song' }));
    expect(player.last.play).toHaveBeenLastCalledWith('vid2');
    vi.restoreAllMocks();
  });
});

describe('loading the playlist', () => {
  it('says so when nobody submitted a song', async () => {
    const { player } = setup({ tracks: [] });
    await screen.findByText('There are no songs to listen to in this round.');
    expect(player.made).toHaveLength(0);
  });

  it('shows the error and tries again', async () => {
    const user = userEvent.setup();
    setPlayerFactory(fakePlayer().factory);
    let fail = true;
    fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member' }),
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'voting')] },
      'GET /api/leagues/:id/rounds/:n/songs': { phase: 'voting', songs: [] },
      'GET /api/leagues/:id/rounds/:n/playlist': () =>
        fail
          ? reply(409, { error: 'The playlist opens when voting does.' })
          : { phase: 'voting', tracks: [track(1)] },
    });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText('The playlist opens when voting does.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Listen' })).toBeInTheDocument();
  });

  it('is shown after the reveal too', async () => {
    const { player } = setup({ phase: 'revealed' });
    await ready(player);
    expect(titles()).toHaveLength(3);
  });

  it('is not shown while songs are still being submitted', async () => {
    setPlayerFactory(fakePlayer().factory);
    const server = fakeServer({
      'GET /api/me': () => meFixture(),
      'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member' }),
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'submission')] },
      'GET /api/leagues/:id/rounds/:n/submissions/mine': { limit: 1, submissions: [] },
    });
    renderApp('/leagues/l1/rounds/1');
    await screen.findByRole('heading', { name: /Round 1/ });
    expect(screen.queryByRole('heading', { name: 'Listen' })).toBeNull();
    expect(server.calls.some((c) => c.path.includes('/playlist'))).toBe(false);
  });
});
