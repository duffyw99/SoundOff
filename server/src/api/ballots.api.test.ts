import { describe, expect, it } from 'vitest';
import { FAKE_VIDEOS } from '../music/fake';
import { paths } from '../domain/paths';
import { DAY } from '../domain/testkit';
import { makeApi, ownerWithLeague, visitor, type Browser } from './testkit';

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** The owner, Sam and Pat each submit a song; Kim submits nothing. Voting is open. */
async function votingRound(settings: Record<string, unknown> = {}) {
  const api = makeApi();
  const base = await ownerWithLeague(api);
  const { leagueId, owner } = base;
  if (Object.keys(settings).length > 0) {
    await owner.patch(`/api/leagues/${leagueId}`, { settings });
  }
  const people: Record<string, Awaited<ReturnType<typeof visitor>>> = {};
  for (const name of ['Sam', 'Pat', 'Kim']) {
    const v = await visitor(api, base.inviteToken, name);
    await owner.post(`/api/leagues/${leagueId}/requests/${v.userId}/approve`);
    people[name] = v;
  }
  await owner.post(`/api/leagues/${leagueId}/launch`, {
    startsAt: new Date(api.h.nowMs + DAY).toISOString(),
  });
  const url = `/api/leagues/${leagueId}/rounds/1`;
  api.h.advance(DAY + 3_600_000);
  const songs: [string, { post: (u: string, b: unknown) => Promise<{ status: number }> }][] = [
    [FAKE_VIDEOS.good.id, owner],
    [FAKE_VIDEOS.good2.id, people.Sam!.browser],
    [FAKE_VIDEOS.unlisted.id, people.Pat!.browser],
  ];
  for (const [id, b] of songs) {
    expect((await b.post(`${url}/submissions`, { link: watch(id) })).status).toBe(201);
  }
  api.h.advance(3 * DAY);
  const tracks = (await people.Sam!.browser.get(`${url}/playlist`)).body.tracks as {
    id: string;
    mine: boolean;
  }[];
  const [a, b] = tracks.filter((t) => !t.mine).map((t) => t.id) as [string, string];
  return {
    api,
    url,
    owner,
    sam: people.Sam!.browser,
    pat: people.Pat!.browser,
    kim: people.Kim!.browser,
    a,
    b,
    own: tracks.find((t) => t.mine)!.id,
  };
}

describe('ballot routes', () => {
  it('needs a signed-in member', async () => {
    const r = await votingRound();
    const signedOut = r.api.browser();
    expect((await signedOut.get(`${r.url}/ballot`)).status).toBe(401);
    expect((await signedOut.put(`${r.url}/ballot`, { votes: {} })).status).toBe(401);
    expect((await signedOut.post(`${r.url}/ballot/submit`, {})).status).toBe(401);
    expect((await signedOut.get(`${r.url}/playlist`)).status).toBe(401);
  });

  it('saves a draft, then submits and locks', async () => {
    const r = await votingRound();
    const draft = await r.sam.put(`${r.url}/ballot`, { votes: { [r.a]: { up: 3 } } });
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({ unspentUp: 7, ballot: { status: 'draft' } });

    const early = await r.sam.post(`${r.url}/ballot/submit`, {});
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/Spend every point/);
    expect(early.body.problems[0].code).toBe('unspent');

    const done = await r.sam.post(`${r.url}/ballot/submit`, {
      votes: { [r.a]: { up: 5 }, [r.b]: { up: 5 } },
    });
    expect(done.status).toBe(200);
    expect(done.body.ballot.status).toBe('final');

    expect((await r.sam.put(`${r.url}/ballot`, { votes: {} })).status).toBe(409);
    expect((await r.sam.post(`${r.url}/ballot/submit`, {})).status).toBe(409);
    expect((await r.sam.get(`${r.url}/ballot`)).body.ballot.status).toBe('final');
  });

  it('refuses points on the caller’s own song with the problem listed', async () => {
    const r = await votingRound();
    const res = await r.sam.put(`${r.url}/ballot`, { votes: { [r.own]: { up: 5 } } });
    expect(res.status).toBe(400);
    expect(res.body.problems).toEqual([expect.objectContaining({ code: 'own-song' })]);
  });

  it('refuses a member who submitted nothing, who can still listen', async () => {
    const r = await votingRound();
    expect((await r.kim.put(`${r.url}/ballot`, { votes: { [r.a]: { up: 1 } } })).status).toBe(403);
    const view = await r.kim.get(`${r.url}/ballot`);
    expect(view.body).toMatchObject({ canVote: false });
    expect(view.body.reason).toMatch(/submitted a song/);
    expect((await r.kim.get(`${r.url}/playlist`)).body.tracks).toHaveLength(3);
  });

  it('is refused once voting has closed', async () => {
    const r = await votingRound();
    r.api.h.advance(4 * DAY);
    expect((await r.sam.put(`${r.url}/ballot`, { votes: {} })).status).toBe(409);
    expect((await r.sam.get(`${r.url}/ballot`)).body).toMatchObject({ canVote: false });
  });

  it('rejects a body that is not an object', async () => {
    const r = await votingRound();
    expect((await r.sam.put(`${r.url}/ballot`, [1, 2])).status).toBe(400);
  });
});

describe('when voting ends', () => {
  it('an admin ending voting early finalizes the drafts', async () => {
    const r = await votingRound();
    await r.sam.put(`${r.url}/ballot`, { votes: { [r.a]: { up: 3 } } });
    const ended = await r.owner.post(`${r.url}/advance`, { from: 'voting' });
    expect(ended.status).toBe(200);
    // Finalized by the admin's action itself, before anyone has read anything.
    const leagueId = r.url.split('/')[3] as string;
    const sams = [...(await r.api.h.ctx.db.list(paths.ballots(leagueId, 1)))];
    expect(sams.map((b) => (b.data as { status: string }).status)).toEqual(['final']);
    const view = await r.sam.get(`${r.url}/ballot`);
    expect(view.body.phase).toBe('revealed');
    expect(view.body.ballot).toMatchObject({ status: 'final', votes: { [r.a]: { up: 3 } } });
  });

  it('the last ballot ends voting at once in Dynamic pacing, and says so', async () => {
    const r = await votingRound({ pacing: 'dynamic' });
    const cast = async (who: Browser) => {
      const tracks = (await who.get(`${r.url}/playlist`)).body.tracks as {
        id: string;
        mine: boolean;
      }[];
      const [x, y] = tracks.filter((t) => !t.mine).map((t) => t.id) as [string, string];
      return who.post(`${r.url}/ballot/submit`, { votes: { [x]: { up: 5 }, [y]: { up: 5 } } });
    };
    expect((await cast(r.sam)).body.votingClosed).toBeUndefined();
    expect((await cast(r.owner)).body.votingClosed).toBeUndefined();
    expect((await r.sam.get(`${r.url}/ballot`)).body.phase).toBe('voting');
    const last = await cast(r.pat);
    expect(last.status).toBe(200);
    expect(last.body.votingClosed).toBe(true);
    expect((await r.sam.get(`${r.url}/ballot`)).body.phase).toBe('revealed');
    // Voting is over, so nothing more can be changed.
    expect((await r.sam.put(`${r.url}/ballot`, { votes: {} })).status).toBe(409);
  });
});
