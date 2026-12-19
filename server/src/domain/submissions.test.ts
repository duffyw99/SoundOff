import { describe, expect, it } from 'vitest';
import { createFakeProvider } from '../music/fake';
import { MusicUnavailableError, type MusicProvider } from '../music/provider';
import type { EntryDoc } from './docs';
import { paths } from './paths';
import { editSong, listMySubmissions, previewSong, submitSong, swapSong } from './submissions';
import { CATALOGUE, START_MS, clockTo, launchedLeague, link, vid } from './submissionsKit';
import type { SubmissionWorld } from './submissionsKit';

const submit = (w: SubmissionWorld, userId: string, body: Record<string, unknown>, round = '1') =>
  submitSong(w.h.ctx, userId, w.league.id, round, body);
const swap = (
  w: SubmissionWorld,
  userId: string,
  id: string,
  body: Record<string, unknown>,
  round = '1',
) => swapSong(w.h.ctx, userId, w.league.id, round, id, body);
const edit = (
  w: SubmissionWorld,
  userId: string,
  id: string,
  body: Record<string, unknown>,
  round = '1',
) => editSong(w.h.ctx, userId, w.league.id, round, id, body);
const mine = (w: SubmissionWorld, userId: string, round = '1') =>
  listMySubmissions(w.h.ctx, userId, w.league.id, round);

describe('submitting a song', () => {
  it('saves the song with a cleaned artist and returns it without anyone’s ID', async () => {
    const w = await launchedLeague();
    const result = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1'), comment: ' Nice ' });
    expect(result.warnings).toEqual([]);
    expect(result.submission).toMatchObject({
      trackId: 'aaaaaaaaaa1',
      url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      title: 'Alpha Song',
      artist: 'Alpha Band',
      channelTitle: 'Alpha Band - Topic',
      durationSeconds: 180,
      comment: 'Nice',
    });
    expect(result.submission.id).toMatch(/^s_/);
    expect(JSON.stringify(result)).not.toContain(w.sam.userId);
    expect(await mine(w, w.sam.userId)).toMatchObject({ limit: 1 });
    expect((await mine(w, w.sam.userId)).submissions).toEqual([result.submission]);
  });

  it('lets the player choose the artist', async () => {
    const w = await launchedLeague();
    const r = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1'), artist: ' My   Pick ' });
    expect(r.submission.artist).toBe('My Pick');
  });

  it('passes the comment and artist checks before looking the song up', async () => {
    const w = await launchedLeague();
    for (const body of [
      { link: link('aaaaaaaaaa1'), comment: 'x'.repeat(281) },
      { link: link('aaaaaaaaaa1'), comment: 5 },
      { link: link('aaaaaaaaaa1'), artist: '   ' },
      { link: link('aaaaaaaaaa1'), artist: 'x'.repeat(101) },
    ]) {
      await expect(submit(w, w.sam.userId, body)).rejects.toMatchObject({ code: 'invalid' });
    }
    expect((await mine(w, w.sam.userId)).submissions).toEqual([]);
  });

  it('refuses a missing or non-text link', async () => {
    const w = await launchedLeague();
    for (const body of [{}, { link: 5 }, { link: '' }, { link: 'not a link' }]) {
      await expect(submit(w, w.sam.userId, body)).rejects.toMatchObject({ code: 'invalid' });
    }
  });

  it('passes the song’s own warnings along', async () => {
    const w = await launchedLeague();
    const r = await submit(w, w.sam.userId, { link: link('ffffffffff6') });
    expect(r.warnings.map((x) => x.code)).toEqual(['unlisted']);
  });
});

describe('who and when', () => {
  it('answers a stranger as if the league does not exist, whatever they send', async () => {
    const w = await launchedLeague();
    const stranger = 'u_' + 'x'.repeat(20);
    for (const body of [{ link: link('aaaaaaaaaa1') }, {}, { comment: 5 }]) {
      await expect(submit(w, stranger, body)).rejects.toMatchObject({ code: 'not-found' });
    }
    await expect(mine(w, stranger)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('refuses a round that does not exist', async () => {
    const w = await launchedLeague({ rounds: 3 });
    for (const round of ['0', '4', 'x', '01', '']) {
      await expect(
        submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') }, round),
      ).rejects.toMatchObject({
        code: 'not-found',
      });
    }
  });

  it('refuses before the round opens, and from the moment it closes', async () => {
    const w = await launchedLeague({}, { open: false });
    const body = { link: link('aaaaaaaaaa1') };
    w.h.advance(START_MS - 1 - w.h.nowMs);
    await expect(submit(w, w.sam.userId, body)).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/not opened/) as string,
    });
    w.h.advance(1); // exactly the opening instant
    await submit(w, w.sam.userId, body);
    clockTo(w, 3); // exactly the closing instant
    await expect(submit(w, w.pat.userId, { link: link('bbbbbbbbbb2') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/closed/) as string,
    });
  });

  it('refuses swaps and edits after the deadline, and still lets the player see their song', async () => {
    const w = await launchedLeague();
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    clockTo(w, 3.5);
    await expect(
      swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(edit(w, w.sam.userId, submission.id, { comment: 'late' })).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await mine(w, w.sam.userId)).submissions[0]?.comment).toBeNull();
  });

  it('keeps every round’s songs separate', async () => {
    const w = await launchedLeague();
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    clockTo(w, 7.5); // round 2 is open
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') }, '2');
    expect((await mine(w, w.sam.userId, '1')).submissions).toHaveLength(1);
    expect((await mine(w, w.sam.userId, '2')).submissions).toHaveLength(1);
  });

  it('shows each player only their own songs', async () => {
    const w = await launchedLeague();
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await submit(w, w.pat.userId, { link: link('bbbbbbbbbb2') });
    const sam = await mine(w, w.sam.userId);
    expect(sam.submissions.map((s) => s.trackId)).toEqual(['aaaaaaaaaa1']);
    expect(JSON.stringify(sam)).not.toContain('bbbbbbbbbb2');
    expect((await mine(w, w.owner.id)).submissions).toEqual([]);
  });
});

describe('songs per player', () => {
  it('refuses a second song when the limit is one, and suggests swapping', async () => {
    const w = await launchedLeague({ songsPerPlayer: 1 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await expect(submit(w, w.sam.userId, { link: link('bbbbbbbbbb2') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/Swap it/) as string,
    });
  });

  it('allows exactly the limit', async () => {
    const w = await launchedLeague({ songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await submit(w, w.sam.userId, { link: link('bbbbbbbbbb2') });
    await expect(submit(w, w.sam.userId, { link: link('cccccccccc3') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/2 songs/) as string,
    });
    expect((await mine(w, w.sam.userId)).submissions).toHaveLength(2);
    // Other players have their own allowance.
    await submit(w, w.pat.userId, { link: link('cccccccccc3') });
  });

  it('does not look the song up when the player is already full', async () => {
    const w = await launchedLeague();
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    let lookups = 0;
    const counting: MusicProvider = {
      kind: 'fake',
      lookup: async (...args) => {
        lookups += 1;
        return createFakeProvider(CATALOGUE).lookup(...args);
      },
    };
    w.h.ctx.music = counting;
    await expect(submit(w, w.sam.userId, { link: link('bbbbbbbbbb2') })).rejects.toBeDefined();
    expect(lookups).toBe(0);
  });
});

describe('duplicates', () => {
  it('blocks the same video from a second player, however the link is written', async () => {
    const w = await launchedLeague({ songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    for (const form of [
      'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      'https://music.youtube.com/watch?v=aaaaaaaaaa1&list=RDx',
      'https://m.youtube.com/watch?v=aaaaaaaaaa1&t=30s',
    ]) {
      await expect(submit(w, w.pat.userId, { link: form })).rejects.toMatchObject({
        code: 'conflict',
        message: expect.stringMatching(/Someone has already/) as string,
      });
    }
    expect((await mine(w, w.pat.userId)).submissions).toEqual([]);
  });

  it('blocks the player’s own repeat with its own message', async () => {
    const w = await launchedLeague({ songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await expect(submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      message: expect.stringMatching(/You have already submitted that song/) as string,
    });
  });

  it('warns, but allows, a matching title (ignoring brackets and labels)', async () => {
    const w = await launchedLeague();
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const r = await submit(w, w.pat.userId, { link: link('dddddddddd4') });
    expect(r.warnings).toEqual([
      { code: 'same-title', message: 'Another song in this round has the same title.' },
    ]);
    expect((await mine(w, w.pat.userId)).submissions).toHaveLength(1);
  });

  it('warns about a matching artist by default, ignoring a leading "The"', async () => {
    const w = await launchedLeague();
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const r = await submit(w, w.pat.userId, { link: link('eeeeeeeeee5') });
    expect(r.warnings.map((x) => x.code)).toEqual(['same-artist']);
  });

  it('ignores artists when the league says off', async () => {
    const w = await launchedLeague({ duplicateArtist: 'off' });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const r = await submit(w, w.pat.userId, { link: link('eeeeeeeeee5') });
    expect(r.warnings).toEqual([]);
  });

  it('refuses a matching artist when the league says block, including the player’s own', async () => {
    const w = await launchedLeague({ duplicateArtist: 'block', songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await expect(submit(w, w.pat.userId, { link: link('eeeeeeeeee5') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/Another song in this round is by that artist/) as string,
    });
    await expect(submit(w, w.sam.userId, { link: link('eeeeeeeeee5') })).rejects.toMatchObject({
      message: expect.stringMatching(/You have already picked a song by that artist/) as string,
    });
    // The refused attempts changed nothing: the artist is still free to nobody but Sam, and Pat can pick another.
    await submit(w, w.pat.userId, { link: link('bbbbbbbbbb2') });
  });

  it('applies a league’s artist setting from the moment it is changed', async () => {
    const w = await launchedLeague({ duplicateArtist: 'warn' });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const league = await w.h.ctx.db.get<{ settings: { duplicateArtist: string } }>(
      `leagues/${w.league.id}`,
    );
    await w.h.ctx.db.set(`leagues/${w.league.id}`, {
      ...league,
      settings: { ...league?.settings, duplicateArtist: 'block' },
    });
    await expect(submit(w, w.pat.userId, { link: link('eeeeeeeeee5') })).rejects.toMatchObject({
      code: 'conflict',
    });
  });
});

describe('songs that cannot be used', () => {
  it('explains why, using the league’s own limits', async () => {
    const w = await launchedLeague({ maxSongSeconds: 600, memberRegions: ['US', 'DE'] });
    const cases: [string, RegExp][] = [
      ['gggggggggg7', /longer than this league’s limit of 10 minutes/],
      ['hhhhhhhhhh8', /blocked in a country/],
      ['iiiiiiiiii9', /does not allow it to play/],
      ['zzzzzzzzzz0', /could not find/],
    ];
    for (const [id, message] of cases) {
      await expect(submit(w, w.sam.userId, { link: link(id) })).rejects.toMatchObject({
        code: 'invalid',
        message: expect.stringMatching(message) as string,
      });
    }
    expect((await mine(w, w.sam.userId)).submissions).toEqual([]);
  });

  it('accepts a region-blocked song when nobody lives there', async () => {
    const w = await launchedLeague({ memberRegions: ['US'] });
    await submit(w, w.sam.userId, { link: link('hhhhhhhhhh8') });
  });

  it('reports an unavailable song service as 503-style and saves nothing', async () => {
    const w = await launchedLeague();
    w.h.ctx.music = {
      kind: 'youtube',
      lookup: async () => {
        throw new MusicUnavailableError();
      },
    };
    await expect(submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      code: 'unavailable',
      message: expect.stringMatching(/not available/) as string,
    });
    expect((await mine(w, w.sam.userId)).submissions).toEqual([]);
  });

  it('does not hide other failures of the song service', async () => {
    const w = await launchedLeague();
    w.h.ctx.music = {
      kind: 'youtube',
      lookup: async () => {
        throw new Error('boom');
      },
    };
    await expect(submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') })).rejects.toThrow('boom');
  });
});

describe('swapping', () => {
  async function samWithSong(settings: Record<string, unknown> = {}) {
    const w = await launchedLeague(settings);
    const { submission } = await submit(w, w.sam.userId, {
      link: link('aaaaaaaaaa1'),
      comment: 'first',
    });
    return { w, submission };
  }

  it('replaces the song in place, keeping its ID, start time and comment', async () => {
    const { w, submission } = await samWithSong();
    w.h.advance(60_000);
    const r = await swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') });
    expect(r.submission).toMatchObject({
      id: submission.id,
      trackId: 'bbbbbbbbbb2',
      title: 'Bravo Song',
      artist: 'Bravo Band',
      comment: 'first',
      createdAt: submission.createdAt,
    });
    expect(r.submission.updatedAt).not.toBe(submission.createdAt);
    expect((await mine(w, w.sam.userId)).submissions).toEqual([r.submission]);
  });

  it('can change the comment at the same time, or clear it', async () => {
    const { w, submission } = await samWithSong();
    const a = await swap(w, w.sam.userId, submission.id, {
      link: link('bbbbbbbbbb2'),
      comment: 'new',
    });
    expect(a.submission.comment).toBe('new');
    const b = await swap(w, w.sam.userId, submission.id, {
      link: link('cccccccccc3'),
      comment: null,
    });
    expect(b.submission.comment).toBeNull();
  });

  it('frees the old video for others and takes the new one', async () => {
    const { w, submission } = await samWithSong();
    await swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') });
    await submit(w, w.pat.userId, { link: link('aaaaaaaaaa1') }); // freed
    await expect(submit(w, w.owner.id, { link: link('bbbbbbbbbb2') })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('keeps the original, and its claims, when the new song is refused', async () => {
    const { w, submission } = await samWithSong();
    await submit(w, w.pat.userId, { link: link('bbbbbbbbbb2') });
    await expect(
      swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      swap(w, w.sam.userId, submission.id, { link: link('iiiiiiiiii9') }),
    ).rejects.toMatchObject({
      code: 'invalid',
    });
    expect((await mine(w, w.sam.userId)).submissions[0]?.trackId).toBe('aaaaaaaaaa1');
    await expect(submit(w, w.owner.id, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('allows swapping to the same video, and to a song by the same artist in block mode', async () => {
    const { w, submission } = await samWithSong({ duplicateArtist: 'block' });
    await swap(w, w.sam.userId, submission.id, { link: link('aaaaaaaaaa1'), comment: 'again' });
    // Same artist as the song being replaced is not a clash with itself.
    const r = await swap(w, w.sam.userId, submission.id, { link: link('eeeeeeeeee5') });
    expect(r.warnings).toEqual([]);
  });

  it('works at the song limit, and only on your own songs', async () => {
    const { w, submission } = await samWithSong({ songsPerPlayer: 1 });
    await swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') });
    await expect(
      swap(w, w.pat.userId, submission.id, { link: link('cccccccccc3') }),
    ).rejects.toMatchObject({
      code: 'not-found',
    });
    for (const id of ['s_' + 'q'.repeat(16), 'bad', '../x']) {
      await expect(swap(w, w.sam.userId, id, { link: link('cccccccccc3') })).rejects.toMatchObject({
        code: 'not-found',
      });
    }
  });

  it('does not look anything up for someone else’s song', async () => {
    const { w, submission } = await samWithSong();
    let lookups = 0;
    w.h.ctx.music = {
      kind: 'fake',
      lookup: async () => {
        lookups += 1;
        throw new Error('should not be called');
      },
    };
    await expect(
      swap(w, w.pat.userId, submission.id, { link: link('bbbbbbbbbb2') }),
    ).rejects.toMatchObject({
      code: 'not-found',
    });
    expect(lookups).toBe(0);
  });
});

describe('editing the comment or artist', () => {
  async function samWithSong(settings: Record<string, unknown> = {}) {
    const w = await launchedLeague(settings);
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    return { w, submission };
  }

  it('changes the comment and nothing else', async () => {
    const { w, submission } = await samWithSong();
    const r = await edit(w, w.sam.userId, submission.id, { comment: ' hello ' });
    expect(r.submission).toEqual({
      ...submission,
      comment: 'hello',
      updatedAt: r.submission.updatedAt,
    });
    const cleared = await edit(w, w.sam.userId, submission.id, { comment: '' });
    expect(cleared.submission.comment).toBeNull();
  });

  it('changes the artist, and warns or refuses by the league setting', async () => {
    const { w, submission } = await samWithSong();
    await submit(w, w.pat.userId, { link: link('bbbbbbbbbb2') });
    const r = await edit(w, w.sam.userId, submission.id, { artist: 'Bravo Band' });
    expect(r.submission.artist).toBe('Bravo Band');
    expect(r.warnings.map((x) => x.code)).toEqual(['same-artist']);

    const b = await samWithSong({ duplicateArtist: 'block' });
    await submit(b.w, b.w.pat.userId, { link: link('bbbbbbbbbb2') });
    await expect(
      edit(b.w, b.w.sam.userId, b.submission.id, { artist: 'the bravo band' }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await mine(b.w, b.w.sam.userId)).submissions[0]?.artist).toBe('Alpha Band');
  });

  it('moves the artist claim, so the old artist is free and the new one taken', async () => {
    const { w, submission } = await samWithSong({ duplicateArtist: 'block' });
    await edit(w, w.sam.userId, submission.id, { artist: 'Somebody Else' });
    await submit(w, w.pat.userId, { link: link('eeeeeeeeee5') }); // "The Alpha Band" is free now
    await expect(
      submit(w, w.owner.id, { link: link('bbbbbbbbbb2'), artist: 'somebody else' }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('needs something to change, and a real value', async () => {
    const { w, submission } = await samWithSong();
    for (const body of [
      {},
      { artist: null },
      { artist: ' ' },
      { comment: 'x'.repeat(281) },
      { comment: 4 },
    ]) {
      await expect(edit(w, w.sam.userId, submission.id, body)).rejects.toMatchObject({
        code: 'invalid',
      });
    }
  });

  it('is only for your own songs, and checks the caller before the body', async () => {
    const { w, submission } = await samWithSong();
    await expect(
      edit(w, w.pat.userId, submission.id, { comment: 'mine now' }),
    ).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(edit(w, 'u_' + 'x'.repeat(20), submission.id, {})).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('stored data', () => {
  it('keeps one document per player and one claim per held video', async () => {
    const w = await launchedLeague({ songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await submit(w, w.sam.userId, { link: link('bbbbbbbbbb2') });
    const entry = await w.h.ctx.db.get<EntryDoc>(paths.entry(w.league.id, 1, w.sam.userId));
    expect(entry?.submissions).toHaveLength(2);
    expect(await w.h.ctx.db.get(paths.claim(w.league.id, 1, 't-aaaaaaaaaa1'))).toEqual({
      holders: [{ submissionId: entry?.submissions[0]?.id, userId: w.sam.userId }],
    });
  });

  it('removes a claim nobody holds any more', async () => {
    const w = await launchedLeague();
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await swap(w, w.sam.userId, submission.id, { link: link('bbbbbbbbbb2') });
    expect(await w.h.ctx.db.get(paths.claim(w.league.id, 1, 't-aaaaaaaaaa1'))).toBeUndefined();
  });

  it('uses a fresh set of made-up songs for these tests', () => {
    expect(CATALOGUE.every((v) => v.id.length === 11)).toBe(true);
    expect(vid('12345678901', 'x').id).toHaveLength(11);
  });
});

describe('previewing a link', () => {
  const preview = (w: SubmissionWorld, userId: string, body: Record<string, unknown>) =>
    previewSong(w.h.ctx, userId, w.league.id, '1', body);

  it('shows the song, the suggested artist and any warnings, and saves nothing', async () => {
    const w = await launchedLeague({ songsPerPlayer: 2 });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const r = await preview(w, w.pat.userId, { link: link('eeeeeeeeee5') });
    expect(r.track).toEqual({
      trackId: 'eeeeeeeeee5',
      url: 'https://www.youtube.com/watch?v=eeeeeeeeee5',
      title: 'Echo Song',
      artist: 'The Alpha Band',
      channelTitle: 'The Alpha Band',
      durationSeconds: 180,
      thumbnailUrl: 'https://i.ytimg.com/vi/eeeeeeeeee5/mqdefault.jpg',
    });
    expect(r.warnings.map((x) => x.code)).toEqual(['same-artist']);
    // Nothing was kept: Pat has no song, and the video is still free for anyone.
    expect((await mine(w, w.pat.userId)).submissions).toEqual([]);
    await submit(w, w.owner.id, { link: link('eeeeeeeeee5') });
  });

  it('refuses what submitting would refuse, with the same messages', async () => {
    const w = await launchedLeague({ duplicateArtist: 'block' });
    await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await expect(preview(w, w.pat.userId, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/Someone has already/) as string,
    });
    await expect(preview(w, w.pat.userId, { link: link('eeeeeeeeee5') })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(preview(w, w.pat.userId, { link: link('iiiiiiiiii9') })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(preview(w, w.pat.userId, { link: 5 })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('needs room for another song, unless it is replacing one', async () => {
    const w = await launchedLeague();
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    await expect(preview(w, w.sam.userId, { link: link('bbbbbbbbbb2') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/Swap it/) as string,
    });
    const r = await preview(w, w.sam.userId, {
      link: link('bbbbbbbbbb2'),
      replacing: submission.id,
    });
    expect(r.track.trackId).toBe('bbbbbbbbbb2');
  });

  it('does not count the song being replaced as a clash', async () => {
    const w = await launchedLeague({ duplicateArtist: 'block' });
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    const same = await preview(w, w.sam.userId, {
      link: link('aaaaaaaaaa1'),
      replacing: submission.id,
    });
    expect(same.warnings).toEqual([]);
    const sameArtist = await preview(w, w.sam.userId, {
      link: link('eeeeeeeeee5'),
      replacing: submission.id,
    });
    expect(sameArtist.warnings).toEqual([]);
  });

  it('only previews a replacement of the caller’s own song', async () => {
    const w = await launchedLeague();
    const { submission } = await submit(w, w.sam.userId, { link: link('aaaaaaaaaa1') });
    for (const replacing of [submission.id, 'bad', 's_' + 'q'.repeat(16)]) {
      await expect(
        preview(w, w.pat.userId, { link: link('bbbbbbbbbb2'), replacing }),
      ).rejects.toMatchObject({
        code: 'not-found',
      });
    }
  });

  it('checks who and when before anything else', async () => {
    const w = await launchedLeague();
    await expect(preview(w, 'u_' + 'x'.repeat(20), {})).rejects.toMatchObject({
      code: 'not-found',
    });
    clockTo(w, 3.5);
    await expect(preview(w, w.sam.userId, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/closed/) as string,
    });
  });

  it('reports an unavailable song service', async () => {
    const w = await launchedLeague();
    w.h.ctx.music = {
      kind: 'youtube',
      lookup: async () => {
        throw new MusicUnavailableError();
      },
    };
    await expect(preview(w, w.sam.userId, { link: link('aaaaaaaaaa1') })).rejects.toMatchObject({
      code: 'unavailable',
    });
  });
});
