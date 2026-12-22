import { fireEvent, screen, waitFor } from '@testing-library/react';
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

beforeEach(() => setPlayerFactory(fakePlayer().factory));
afterEach(() => {
  setPlayerFactory();
  vi.unstubAllGlobals();
});

const base = {
  'GET /api/me': () => meFixture(),
  'GET /api/leagues/:id': leagueFixture({ launched: true, role: 'member' }),
  'GET /api/leagues/:id/requests': [],
  // The listening screen's playlist, which these tests do not look at.
  'GET /api/leagues/:id/rounds/:index/playlist': { phase: 'voting', tracks: [] },
  'GET /api/leagues/:id/rounds/:index/ballot': {
    phase: 'voting',
    canVote: false,
    reason: 'Not now.',
    limits: null,
    ballot: null,
  },
};
const previewOf = (n: number, warnings: Array<{ code: string; message: string }> = []) => ({
  track: {
    trackId: `track${n}`,
    url: `https://www.youtube.com/watch?v=track${n}`,
    title: `Song ${n}`,
    artist: `Artist ${n}`,
    channelTitle: `Channel ${n}`,
    durationSeconds: 215,
    thumbnailUrl: `https://i.ytimg.com/vi/track${n}/mqdefault.jpg`,
  },
  warnings,
});

/** A small stand-in for the server that keeps the player's songs between calls. */
function songServer(
  options: {
    limit?: number;
    songs?: ReturnType<typeof songFixture>[];
    phase?: Parameters<typeof liveRound>[1];
    /** What the league-wide songs endpoint answers once submissions have closed. */
    all?: Record<string, unknown>[];
  } = {},
) {
  const songs = [...(options.songs ?? [])];
  const limit = options.limit ?? 1;
  const server = fakeServer({
    ...base,
    'GET /api/leagues/:id/rounds': {
      launched: true,
      rounds: [liveRound(1, options.phase ?? 'submission')],
    },
    'GET /api/leagues/:id/rounds/:index/submissions/mine': () => ({ limit, submissions: songs }),
    'GET /api/leagues/:id/rounds/:index/songs': () => ({
      phase: options.phase ?? 'submission',
      songs: options.all ?? [],
    }),
    'POST /api/leagues/:id/rounds/:index/submissions/preview': ({ body }) => {
      const link = (body as { link: string }).link;
      const n = Number(/(\d+)$/.exec(link)?.[1] ?? 1);
      if (link.includes('bad'))
        return reply(400, { error: 'That does not look like a YouTube link.' });
      if (link.includes('taken'))
        return reply(409, {
          error: 'Someone has already submitted that song in this round. Pick another.',
        });
      if (link.includes('down'))
        return reply(503, {
          error: 'Song lookup is not available right now. Please try again later.',
        });
      if (link.includes('warn'))
        return previewOf(n, [
          { code: 'same-title', message: 'Another song in this round has the same title.' },
        ]);
      return previewOf(n);
    },
    'POST /api/leagues/:id/rounds/:index/submissions': ({ body }) => {
      const b = body as { link: string; artist?: string; comment?: string | null };
      const n = Number(/(\d+)$/.exec(b.link)?.[1] ?? 1);
      const song = songFixture(n, {
        artist: b.artist ?? `Artist ${n}`,
        comment: b.comment ?? null,
      });
      songs.push(song);
      return reply(201, { submission: song, warnings: [] });
    },
    'PUT /api/leagues/:id/rounds/:index/submissions/:sid': ({ body, params }) => {
      const b = body as { link: string; artist?: string; comment?: string | null };
      const n = Number(/(\d+)$/.exec(b.link)?.[1] ?? 1);
      const at = songs.findIndex((s) => s.id === params.sid);
      const song = songFixture(n, {
        id: params.sid,
        artist: b.artist ?? `Artist ${n}`,
        comment: b.comment ?? null,
      });
      songs[at] = song;
      return { submission: song, warnings: [] };
    },
    'PATCH /api/leagues/:id/rounds/:index/submissions/:sid': ({ body, params }) => {
      const b = body as { artist?: string; comment?: string | null };
      const at = songs.findIndex((s) => s.id === params.sid);
      songs[at] = {
        ...songs[at]!,
        ...(b.artist ? { artist: b.artist } : {}),
        comment: b.comment ?? null,
      };
      return {
        submission: songs[at],
        warnings: [
          { code: 'same-artist', message: 'Another song in this round is by the same artist.' },
        ],
      };
    },
  });
  return { ...server, songs };
}

const paste = async (text: string) => {
  const box = await screen.findByLabelText('YouTube link');
  fireEvent.change(box, { target: { value: text } });
  await userEvent.click(screen.getByRole('button', { name: 'Check link' }));
};

describe('round page', () => {
  it('shows the theme, the time left and the phase', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByRole('heading', { name: 'Round 1' })).toBeInTheDocument();
    expect(screen.getByText('Taking songs')).toBeInTheDocument();
    expect(screen.getByText('Theme 1')).toBeInTheDocument();
    expect(screen.getByText('About theme 1.')).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === 'P' && /left to submit/.test(el.textContent ?? ''),
      ),
    ).toBeInTheDocument();
  });

  it('before the round opens, keeps the theme hidden and shows no song forms', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'scheduled')] },
    });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText(/theme appears when the round opens/)).toBeInTheDocument();
    expect(screen.getByText(/Opens .*, in /)).toBeInTheDocument();
    expect(screen.queryByLabelText('YouTube link')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('submissions'))).toBe(false);
  });

  it('says when a round does not exist', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/9');
    expect(await screen.findByRole('heading', { name: 'Round not found' })).toBeInTheDocument();
  });

  const own = (n: number) => songFixture(n, { mine: true });

  it('during voting, shows the playlist and the ballot, and no submission form', async () => {
    const track = (n: number, mine: boolean) => ({
      id: `s_${n}`,
      trackId: `t${n}`,
      url: `https://www.youtube.com/watch?v=t${n}`,
      title: `Song ${n}`,
      artist: `Artist ${n}`,
      durationSeconds: 200,
      thumbnailUrl: '',
      mine,
    });
    fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'voting')] },
      'GET /api/leagues/:id/rounds/:index/songs': () => ({ phase: 'voting', songs: [] }),
      'GET /api/leagues/:id/rounds/:index/playlist': {
        phase: 'voting',
        tracks: [track(1, false), track(2, true), track(3, false)],
      },
    });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByRole('heading', { name: 'Listen' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your ballot' })).toBeInTheDocument();
    expect(screen.getAllByText('Your pick')).toHaveLength(1);
    expect(screen.queryByText(/Picked by/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('YouTube link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Swap song/ })).not.toBeInTheDocument();
  });

  it('after the reveal, says who picked each song', async () => {
    const withName = (n: number, name: string) =>
      songFixture(n, { mine: false, submitter: { id: `u${n}`, displayName: name } });
    songServer({ phase: 'revealed', all: [withName(1, 'Sam'), own(2)] });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText('Picked by Sam')).toBeInTheDocument();
    expect(screen.getByText('Your pick')).toBeInTheDocument();
  });

  it('says so when nobody submitted', async () => {
    songServer({ phase: 'revealed', all: [] });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText('Nobody submitted a song in this round.')).toBeInTheDocument();
  });

  it('offers another try when the songs cannot be loaded', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [liveRound(1, 'revealed')] },
      'GET /api/leagues/:id/rounds/:index/songs': () => reply(500, { error: 'Something broke.' }),
    });
    renderApp('/leagues/l1/rounds/1');
    expect(await screen.findByText('Something broke.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('never asks for anyone else’s songs', async () => {
    const { calls } = songServer({ limit: 2, songs: [songFixture(1)] });
    renderApp('/leagues/l1/rounds/1');
    await screen.findByText('Song 1');
    await paste('https://youtu.be/track2');
    expect(calls.every((c) => !/\/songs(\?|$)/.test(c.path))).toBe(true);
    expect(
      calls
        .filter((c) => c.path.includes('submissions'))
        .every((c) => /submissions(\/mine|\/preview)?$/.test(c.path)),
    ).toBe(true);
  });

  it('refetches once when the deadline passes, without looping', async () => {
    const stale = liveRound(1, 'voting', { phase: 'submission' });
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id/rounds': { launched: true, rounds: [stale] },
      'GET /api/leagues/:id/rounds/:index/submissions/mine': { limit: 1, submissions: [] },
      'GET /api/leagues/:id/rounds/:index/songs': { phase: 'voting', songs: [] },
    });
    renderApp('/leagues/l1/rounds/1');
    await screen.findByText('Voting');
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/rounds')).length).toBe(2));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls.filter((c) => c.path.endsWith('/rounds')).length).toBe(2);
  });
});

describe('submitting a song', () => {
  it('checks the link, shows the song, and submits with the artist and comment', async () => {
    const { calls } = songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('  https://youtu.be/track7 ');

    const heading = await screen.findByRole('heading', { name: 'Is this your song?' });
    expect(heading).toHaveFocus();
    expect(screen.getByText('Song 7')).toBeInTheDocument();
    expect(screen.getByText(/Artist 7 · Channel 7 · 3:35/)).toBeInTheDocument();
    expect(screen.getByLabelText('Artist')).toHaveValue('Artist 7');
    expect(calls.find((c) => c.path.endsWith('/preview'))?.body).toEqual({
      link: 'https://youtu.be/track7',
    });
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/submissions'))).toBe(false);

    await userEvent.clear(screen.getByLabelText('Artist'));
    await userEvent.type(screen.getByLabelText('Artist'), 'The Real Artist');
    await userEvent.type(screen.getByLabelText('Comment'), 'Play it loud');
    await userEvent.click(screen.getByRole('button', { name: 'Submit song' }));

    expect(await screen.findByText('Song submitted.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/submissions'))?.body).toEqual(
      {
        link: 'https://youtu.be/track7',
        artist: 'The Real Artist',
        comment: 'Play it loud',
      },
    );
    expect(await screen.findByText('“Play it loud”')).toBeInTheDocument();
    expect(screen.getByText(/The Real Artist/)).toBeInTheDocument();
    // The limit is one, so the form is gone and the card has focus.
    expect(screen.queryByLabelText('YouTube link')).not.toBeInTheDocument();
    expect(screen.getByText(/submitted all 1 song/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Your song: Song 7')).toHaveFocus());
  });

  it('shows the warnings from the check and still lets the player go ahead', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/warn3');
    expect(
      await screen.findByText(/Another song in this round has the same title/),
    ).toBeInTheDocument();
    expect(screen.getByText(/You can still go ahead/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit song' }));
    expect(await screen.findByText('Song submitted.')).toBeInTheDocument();
  });

  it('puts a problem with the link next to the box, and keeps what was pasted', async () => {
    const { calls } = songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/bad1');
    expect(await screen.findByText('That does not look like a YouTube link.')).toBeInTheDocument();
    expect(screen.getByLabelText('YouTube link')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('YouTube link')).toHaveFocus();
    expect(screen.getByLabelText('YouTube link')).toHaveValue('https://youtu.be/bad1');
    expect(calls.some((c) => c.path.endsWith('submissions') && c.method === 'POST')).toBe(false);
  });

  it('tells the player when a song is already taken, without saying by whom', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/taken1');
    expect(await screen.findByText(/Someone has already submitted that song/)).toBeInTheDocument();
  });

  it('shows an unavailable song service as a notice', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/down1');
    expect(await screen.findByRole('alert')).toHaveTextContent('not available right now');
  });

  it('does not send an empty link', async () => {
    const { calls } = songServer();
    renderApp('/leagues/l1/rounds/1');
    await userEvent.click(await screen.findByRole('button', { name: 'Check link' }));
    expect(screen.getByText('Paste a YouTube link.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('lets the player go back and use a different link', async () => {
    songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/track2');
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different link' }));
    expect(await screen.findByLabelText('YouTube link')).toHaveValue('https://youtu.be/track2');
    await waitFor(() => expect(screen.getByLabelText('YouTube link')).toHaveFocus());
  });

  it('checks the artist and comment before sending', async () => {
    const { calls } = songServer();
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/track2');
    await userEvent.clear(await screen.findByLabelText('Artist'));
    await userEvent.click(screen.getByRole('button', { name: 'Submit song' }));
    expect(screen.getByText('The artist cannot be blank.')).toBeInTheDocument();
    expect(screen.getByLabelText('Artist')).toHaveFocus();

    await userEvent.type(screen.getByLabelText('Artist'), 'Someone');
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'x'.repeat(281) } });
    await userEvent.click(screen.getByRole('button', { name: 'Submit song' }));
    expect(
      screen.getByText(/up to 280 characters/, { selector: '.field-error' }),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/submissions'))).toBe(false);
  });

  it('keeps everything typed when saving fails', async () => {
    songServer();
    // Replace the save route with a failure after the preview worked.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const json = (status: number, body: unknown) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json' },
          });
        if (url.endsWith('/api/me')) return json(200, meFixture());
        if (url.endsWith('/rounds'))
          return json(200, { launched: true, rounds: [liveRound(1, 'submission')] });
        if (url.endsWith('/mine')) return json(200, { limit: 1, submissions: [] });
        if (url.endsWith('/preview')) return json(200, previewOf(4));
        if (init?.method === 'POST')
          return json(409, { error: 'Submissions for this round are closed.' });
        return json(200, leagueFixture({ launched: true, role: 'member' }));
      }),
    );
    renderApp('/leagues/l1/rounds/1');
    await paste('https://youtu.be/track4');
    await userEvent.type(await screen.findByLabelText('Comment'), 'Keep me');
    await userEvent.click(screen.getByRole('button', { name: 'Submit song' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('closed');
    expect(screen.getByLabelText('Comment')).toHaveValue('Keep me');
  });

  it('with several songs allowed, offers another after each one', async () => {
    songServer({ limit: 2, songs: [songFixture(1)] });
    renderApp('/leagues/l1/rounds/1');
    expect(
      await screen.findByText('1 of 2 submitted. You can swap or edit until the deadline.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Add another song' })).toBeInTheDocument();
    await paste('https://youtu.be/track2');
    await userEvent.click(await screen.findByRole('button', { name: 'Submit song' }));
    expect(
      await screen.findByText('2 of 2 submitted. You can swap or edit until the deadline.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('YouTube link')).not.toBeInTheDocument();
  });
});

describe('changing your mind', () => {
  it('swaps a song, checking the new one against the old', async () => {
    const { calls } = songServer({ songs: [songFixture(1, { comment: 'First pick' })] });
    renderApp('/leagues/l1/rounds/1');
    await userEvent.click(await screen.findByRole('button', { name: /Swap song/ }));
    await paste('https://youtu.be/track5');

    expect(await screen.findByRole('heading', { name: 'Swap to this song?' })).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/preview'))?.body).toEqual({
      link: 'https://youtu.be/track5',
      replacing: songFixture(1).id,
    });
    expect(screen.getByLabelText('Comment')).toHaveValue('First pick');
    await userEvent.click(screen.getByRole('button', { name: 'Swap to this song' }));

    expect(await screen.findByText('Song swapped.')).toBeInTheDocument();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe(`/api/leagues/l1/rounds/1/submissions/${songFixture(1).id}`);
    expect(put?.body).toMatchObject({ link: 'https://youtu.be/track5', comment: 'First pick' });
    expect(await screen.findByText('Song 5')).toBeInTheDocument();
    expect(screen.queryByText('Song 1')).not.toBeInTheDocument();
  });

  it('can cancel a swap and get the song back with focus', async () => {
    songServer({ songs: [songFixture(1)] });
    renderApp('/leagues/l1/rounds/1');
    await userEvent.click(await screen.findByRole('button', { name: /Swap song/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Song 1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Your song: Song 1')).toHaveFocus());
    expect(screen.getByRole('button', { name: /Swap song/ })).toBeInTheDocument();
  });

  it('edits the comment and artist and shows any warning that follows', async () => {
    const { calls } = songServer({ songs: [songFixture(1)] });
    renderApp('/leagues/l1/rounds/1');
    await userEvent.click(await screen.findByRole('button', { name: /Edit details/ }));
    expect(screen.getByLabelText('Artist')).toHaveFocus();
    await userEvent.clear(screen.getByLabelText('Artist'));
    await userEvent.type(screen.getByLabelText('Artist'), 'Another Name');
    await userEvent.type(screen.getByLabelText('Comment'), 'Better note');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
    expect(
      screen.getByText(/Another song in this round is by the same artist/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Another song in this round is by the same artist/)).toHaveClass(
      'warning-strong',
    );
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      artist: 'Another Name',
      comment: 'Better note',
    });
    expect(await screen.findByText('“Better note”')).toBeInTheDocument();
  });

  it('clears a comment when it is emptied', async () => {
    const { calls } = songServer({ songs: [songFixture(1, { comment: 'Old note' })] });
    renderApp('/leagues/l1/rounds/1');
    await userEvent.click(await screen.findByRole('button', { name: /Edit details/ }));
    await userEvent.clear(screen.getByLabelText('Comment'));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Changes saved.');
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ comment: null });
  });
});
