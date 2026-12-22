import { describe, expect, it } from 'vitest';
import { getBallot, saveBallot, submitBallot } from './ballots';
import { deleteLeague } from './leagues';
import { paths } from './paths';
import { getPlaylist, listRoundSongs, submitSong } from './submissions';
import { clockTo, launchedLeague, link, type SubmissionWorld } from './submissionsKit';
import { approvedMember } from './testkit';
import type { BallotDoc, RoundDoc } from './docs';

/** Owner, Sam and Pat each submit one song; Kim is a member who submits nothing. */
async function votingWorld(settings: Record<string, unknown> = {}) {
  const w = await launchedLeague(settings);
  const kim = await approvedMember(
    w.h,
    w.league,
    w.league.inviteToken as string,
    w.owner.id,
    'Kim',
  );
  const picks = {
    [w.owner.id]: 'aaaaaaaaaa1',
    [w.sam.userId]: 'bbbbbbbbbb2',
    [w.pat.userId]: 'cccccccccc3',
  };
  for (const [id, video] of Object.entries(picks)) {
    await submitSong(w.h.ctx, id, w.league.id, '1', { link: link(video) });
  }
  return { w, kim: kim.userId };
}

const open = (w: SubmissionWorld) => clockTo(w, 4);
const playlist = (w: SubmissionWorld, userId: string) =>
  getPlaylist(w.h.ctx, userId, w.league.id, '1');
const ballot = (w: SubmissionWorld, userId: string) => getBallot(w.h.ctx, userId, w.league.id, '1');
const save = (w: SubmissionWorld, userId: string, body: Record<string, unknown>) =>
  saveBallot(w.h.ctx, userId, w.league.id, '1', body);
const submit = (w: SubmissionWorld, userId: string, body: Record<string, unknown> = {}) =>
  submitBallot(w.h.ctx, userId, w.league.id, '1', body);

/** The songs Sam may score, in playlist order. */
async function othersOf(w: SubmissionWorld, userId: string) {
  return (await playlist(w, userId)).tracks.filter((t) => !t.mine).map((t) => t.id);
}

describe('the playlist', () => {
  it('opens with voting, and not before', async () => {
    const { w } = await votingWorld();
    for (const days of [0.5, 2]) {
      clockTo(w, days);
      await expect(playlist(w, w.sam.userId)).rejects.toMatchObject({ code: 'conflict' });
    }
    open(w);
    expect((await playlist(w, w.sam.userId)).tracks).toHaveLength(3);
  });

  it('is the same order for everyone, who submitted or not, and does not change', async () => {
    const { w, kim } = await votingWorld();
    open(w);
    const orders = [];
    for (const id of [w.owner.id, w.sam.userId, w.pat.userId, kim]) {
      orders.push((await playlist(w, id)).tracks.map((t) => t.id));
    }
    for (const o of orders) expect(o).toEqual(orders[0]);
    expect(new Set(orders[0]).size).toBe(3);

    clockTo(w, 5);
    expect((await playlist(w, w.sam.userId)).tracks.map((t) => t.id)).toEqual(orders[0]);
    clockTo(w, 8); // revealed
    expect((await playlist(w, w.sam.userId)).tracks.map((t) => t.id)).toEqual(orders[0]);
  });

  it('is stored once on the round, listing only song IDs', async () => {
    const { w } = await votingWorld();
    open(w);
    expect(
      (await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, 1)))?.playlistOrder,
    ).toBeUndefined();
    const order = (await playlist(w, w.sam.userId)).tracks.map((t) => t.id);
    const stored = (await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, 1)))?.playlistOrder;
    expect(stored).toEqual(order);
    for (const id of [w.owner.id, w.sam.userId, w.pat.userId]) {
      expect(JSON.stringify(stored)).not.toContain(id);
    }
  });

  it('keeps an order that is already stored, whatever the shuffle would give', async () => {
    const { w } = await votingWorld();
    open(w);
    const natural = (await playlist(w, w.sam.userId)).tracks.map((t) => t.id);
    const reversed = [...natural].reverse();
    const round = (await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, 1))) as RoundDoc;
    await w.h.ctx.db.set(paths.round(w.league.id, 1), { ...round, playlistOrder: reversed });
    expect((await playlist(w, w.pat.userId)).tracks.map((t) => t.id)).toEqual(reversed);
    expect(
      (await listRoundSongs(w.h.ctx, w.owner.id, w.league.id, '1')).songs.map((s) => s.id),
    ).toEqual(reversed);
  });

  it('is the order of the songs list as well, and marks only the caller’s own song', async () => {
    const { w } = await votingWorld();
    open(w);
    const tracks = (await playlist(w, w.sam.userId)).tracks;
    const songs = (await listRoundSongs(w.h.ctx, w.sam.userId, w.league.id, '1')).songs;
    expect(songs.map((s) => s.id)).toEqual(tracks.map((t) => t.id));
    expect(tracks.filter((t) => t.mine)).toHaveLength(1);
    const other = (await listRoundSongs(w.h.ctx, w.pat.userId, w.league.id, '1')).songs;
    expect(other.map((s) => s.id)).toEqual(tracks.map((t) => t.id));
  });

  it('names nobody and carries no comment', async () => {
    const { w } = await votingWorld();
    open(w);
    const text = JSON.stringify(await playlist(w, w.owner.id));
    for (const secret of [w.owner.id, w.sam.userId, w.pat.userId, 'Sam', 'Pat', 'Olivia']) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/submitter|comment/);
  });

  it('is closed to people outside the league', async () => {
    const { w } = await votingWorld();
    open(w);
    await expect(playlist(w, 'u_nobody0000000000000000')).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('reading a ballot', () => {
  it('says nothing about the songs before voting opens', async () => {
    const { w } = await votingWorld();
    clockTo(w, 2);
    expect(await ballot(w, w.sam.userId)).toEqual({
      phase: 'submission',
      canVote: false,
      reason: 'Voting has not opened yet.',
      limits: null,
      ballot: null,
    });
  });

  it('tells a submitter what they may spend', async () => {
    const { w } = await votingWorld();
    open(w);
    const r = await ballot(w, w.sam.userId);
    expect(r).toMatchObject({ phase: 'voting', canVote: true, reason: null, ballot: null });
    expect(r.limits).toMatchObject({ votable: 2, upPool: 10, upCap: 5 });
  });

  it('tells a member who submitted nothing why they cannot vote', async () => {
    const { w, kim } = await votingWorld();
    open(w);
    const r = await ballot(w, kim);
    expect(r.canVote).toBe(false);
    expect(r.reason).toMatch(/submitted a song/);
  });

  it('is closed to people outside the league', async () => {
    const { w } = await votingWorld();
    open(w);
    await expect(ballot(w, 'u_nobody0000000000000000')).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(getBallot(w.h.ctx, w.sam.userId, w.league.id, '999')).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('saving a draft', () => {
  it('keeps what was sent, may leave points unspent, and is replaced by the next save', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    const first = await save(w, w.sam.userId, {
      votes: { [a as string]: { up: 3, comment: 'ok' } },
    });
    expect(first).toMatchObject({ unspentUp: 7, unspentDown: 0 });
    expect(first.ballot).toMatchObject({ status: 'draft', finalizedAt: null });
    expect(first.ballot.votes).toEqual({ [a as string]: { up: 3, down: 0, comment: 'ok' } });

    await save(w, w.sam.userId, { votes: { [b as string]: { up: 4 } } });
    const read = await ballot(w, w.sam.userId);
    expect(read.ballot?.votes).toEqual({ [b as string]: { up: 4, down: 0, comment: null } });
  });

  it('refuses a vote on the caller’s own song, naming the problem', async () => {
    const { w } = await votingWorld();
    open(w);
    const own = (await playlist(w, w.sam.userId)).tracks.find((t) => t.mine)?.id as string;
    const error = await save(w, w.sam.userId, { votes: { [own]: { up: 5 } } }).catch((e) => e);
    expect(error).toMatchObject({ code: 'invalid' });
    expect(error.details.problems[0]).toMatchObject({ code: 'own-song', songId: own });
    expect((await ballot(w, w.sam.userId)).ballot).toBeNull();
  });

  it('reports every problem at once', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    const error = await save(w, w.sam.userId, {
      votes: { [a as string]: { up: 9 }, [b as string]: { up: 9 }, nope: { up: 1 } },
    }).catch((e) => e);
    const codes = error.details.problems.map((p: { code: string }) => p.code).sort();
    expect(codes).toEqual(['over-cap', 'over-cap', 'over-pool', 'unknown-song']);
    expect(error.message).toMatch(/and 3 more/);
  });

  it('needs votes to save', async () => {
    const { w } = await votingWorld();
    open(w);
    await expect(save(w, w.sam.userId, {})).rejects.toMatchObject({ code: 'invalid' });
    await expect(save(w, w.sam.userId, { votes: 'x' })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('is refused for a member who submitted nothing', async () => {
    const { w, kim } = await votingWorld();
    open(w);
    const [a] = await othersOf(w, w.sam.userId);
    await expect(save(w, kim, { votes: { [a as string]: { up: 1 } } })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(submit(w, kim, { votes: {} })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('is refused before voting opens and after it closes', async () => {
    const { w } = await votingWorld();
    clockTo(w, 2);
    await expect(save(w, w.sam.userId, { votes: {} })).rejects.toMatchObject({ code: 'conflict' });
    open(w);
    const [a] = await othersOf(w, w.sam.userId);
    await save(w, w.sam.userId, { votes: { [a as string]: { up: 1 } } });
    clockTo(w, 8);
    await expect(save(w, w.sam.userId, { votes: {} })).rejects.toMatchObject({ code: 'conflict' });
    await expect(submit(w, w.sam.userId, { votes: {} })).rejects.toMatchObject({
      code: 'conflict',
    });
  });
});

describe('submitting a ballot', () => {
  const full = (a: string, b: string) => ({ votes: { [a]: { up: 5 }, [b]: { up: 5 } } });

  it('locks a ballot that spends every point', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    const r = await submit(w, w.sam.userId, full(a as string, b as string));
    expect(r).toMatchObject({ unspentUp: 0, unspentDown: 0 });
    expect(r.ballot).toMatchObject({ status: 'final' });
    expect(r.ballot.finalizedAt).toBe(w.h.ctx.now().toISOString());
    expect((await ballot(w, w.sam.userId)).ballot?.status).toBe('final');
  });

  it('refuses unspent points and says how many are left, leaving the draft as it was', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a] = await othersOf(w, w.sam.userId);
    await save(w, w.sam.userId, { votes: { [a as string]: { up: 5 } } });
    const error = await submit(w, w.sam.userId, { votes: { [a as string]: { up: 5 } } }).catch(
      (e) => e,
    );
    expect(error).toMatchObject({ code: 'invalid' });
    expect(error.message).toContain('5 up points');
    expect(error.details.problems[0].code).toBe('unspent');
    expect((await ballot(w, w.sam.userId)).ballot?.status).toBe('draft');
  });

  it('uses the saved draft when no votes are sent', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    await save(w, w.sam.userId, full(a as string, b as string));
    const r = await submit(w, w.sam.userId);
    expect(r.ballot.status).toBe('final');
    expect(Object.keys(r.ballot.votes).sort()).toEqual([a, b].sort());
  });

  it('with nothing sent and no draft, refuses because every point is unspent', async () => {
    const { w } = await votingWorld();
    open(w);
    await expect(submit(w, w.sam.userId)).rejects.toMatchObject({ code: 'invalid' });
  });

  it('is locked afterwards: no change, no second submission', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    await submit(w, w.sam.userId, full(a as string, b as string));
    const again = { votes: { [b as string]: { up: 5 }, [a as string]: { up: 5, comment: 'new' } } };
    await expect(save(w, w.sam.userId, again)).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('locked'),
    });
    await expect(submit(w, w.sam.userId, again)).rejects.toMatchObject({ code: 'conflict' });
    const stored = await w.h.ctx.db.get<BallotDoc>(paths.ballot(w.league.id, 1, w.sam.userId));
    expect(stored?.votes[a as string]?.comment).toBeNull();
  });

  it('accepts a ballot once no song can take more points, even with points left', async () => {
    // Pool 10, cap 5, 4 down points, two songs to score: the league's caps are not raised.
    const { w } = await votingWorld({ downvotesEnabled: true, downvotePool: 4, perSongCap: 5 });
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    const limits = (await ballot(w, w.sam.userId)).limits;
    expect(limits).toMatchObject({ votable: 2, upCap: 5, downCap: 5 });
    // Both songs at the up cap: the 4 down points have nowhere to go.
    const ok = await submit(w, w.sam.userId, {
      votes: { [a as string]: { up: 5 }, [b as string]: { up: 5 } },
    });
    expect(ok).toMatchObject({ unspentUp: 0, unspentDown: 4 });
  });

  it('still refuses to submit while a song could take more', async () => {
    const { w } = await votingWorld({ downvotesEnabled: true, downvotePool: 4, perSongCap: 5 });
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    await expect(
      submit(w, w.sam.userId, { votes: { [a as string]: { up: 5 }, [b as string]: { up: 4 } } }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('privacy of ballots', () => {
  it('shows each person only their own ballot, whatever the phase', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    await submit(w, w.sam.userId, {
      votes: { [a as string]: { up: 5, comment: 'sam-secret-note' }, [b as string]: { up: 5 } },
    });
    for (const days of [4, 5, 8]) {
      clockTo(w, days);
      for (const id of [w.owner.id, w.pat.userId]) {
        const text = JSON.stringify(await ballot(w, id));
        expect(text).not.toContain('sam-secret-note');
        expect(text).not.toContain(w.sam.userId);
        expect((await ballot(w, id)).ballot).toBeNull();
      }
    }
    expect(JSON.stringify(await ballot(w, w.sam.userId))).toContain('sam-secret-note');
  });

  it('is removed with the league', async () => {
    const { w } = await votingWorld();
    open(w);
    const [a, b] = await othersOf(w, w.sam.userId);
    await submit(w, w.sam.userId, {
      votes: { [a as string]: { up: 5 }, [b as string]: { up: 5 } },
    });
    expect(await w.h.ctx.db.list(paths.ballots(w.league.id, 1))).toHaveLength(1);
    await deleteLeague(w.h.ctx, w.owner.id, w.league.id, w.league.name);
    expect(await w.h.ctx.db.list(paths.ballots(w.league.id, 1))).toHaveLength(0);
  });
});
