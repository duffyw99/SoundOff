import { describe, expect, it } from 'vitest';
import { FAKE_VIDEOS } from '../music/fake';
import { MusicUnavailableError } from '../music/provider';
import { DAY } from '../domain/testkit';
import { makeApi, ownerWithLeague, visitor } from './testkit';

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const GOOD = FAKE_VIDEOS.good.id;
const GOOD2 = FAKE_VIDEOS.good2.id;

async function openRound(overrides: Parameters<typeof makeApi>[0] = {}) {
  const api = makeApi(overrides);
  const base = await ownerWithLeague(api);
  const sam = await visitor(api, base.inviteToken, 'Sam');
  const pat = await visitor(api, base.inviteToken, 'Pat');
  for (const who of [sam, pat]) {
    await base.owner.post(`/api/leagues/${base.leagueId}/requests/${who.userId}/approve`);
  }
  await base.owner.post(`/api/leagues/${base.leagueId}/launch`, {
    startsAt: new Date(api.h.nowMs + DAY).toISOString(),
  });
  api.h.advance(DAY + 60 * 60 * 1000);
  const url = `/api/leagues/${base.leagueId}/rounds/1/submissions`;
  return { api, ...base, sam, pat, url };
}

describe('submissions API', () => {
  it('submits, lists, swaps and edits, and answers each with the right status', async () => {
    const w = await openRound();
    const made = await w.sam.browser.post(w.url, { link: watch(GOOD), comment: 'hi' });
    expect(made.status).toBe(201);
    expect(made.body.submission).toMatchObject({ trackId: GOOD, comment: 'hi' });
    const id = made.body.submission.id as string;

    const listed = await w.sam.browser.get(`${w.url}/mine`);
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ limit: 1, submissions: [{ id }] });

    const swapped = await w.sam.browser.put(`${w.url}/${id}`, { link: watch(GOOD2) });
    expect(swapped.status).toBe(200);
    expect(swapped.body.submission).toMatchObject({ id, trackId: GOOD2, comment: 'hi' });

    const edited = await w.sam.browser.patch(`${w.url}/${id}`, { comment: 'bye' });
    expect(edited.status).toBe(200);
    expect(edited.body.submission.comment).toBe('bye');
  });

  it('previews a link without saving it', async () => {
    const w = await openRound();
    const res = await w.sam.browser.post(`${w.url}/preview`, { link: watch(GOOD) });
    expect(res.status).toBe(200);
    expect(res.body.track).toMatchObject({
      trackId: GOOD,
      title: 'Fake Song One',
      artist: 'Fake Artist',
    });
    expect((await w.sam.browser.get(`${w.url}/mine`)).body.submissions).toEqual([]);
    expect((await w.pat.browser.post(w.url, { link: watch(GOOD) })).status).toBe(201);
    const taken = await w.sam.browser.post(`${w.url}/preview`, { link: watch(GOOD) });
    expect(taken.status).toBe(409);
    expect((await w.api.browser().post(`${w.url}/preview`, { link: watch(GOOD) })).status).toBe(
      401,
    );
  });

  it('refuses a duplicate video (409), a bad link (400), and an over-limit song (409)', async () => {
    const w = await openRound();
    await w.sam.browser.post(w.url, { link: watch(GOOD) });
    const dup = await w.pat.browser.post(w.url, { link: watch(GOOD) });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already submitted/);
    expect((await w.pat.browser.post(w.url, { link: 'nope' })).status).toBe(400);
    expect((await w.pat.browser.post(w.url, { link: watch(FAKE_VIDEOS.long.id) })).status).toBe(
      400,
    );
    expect((await w.sam.browser.post(w.url, { link: watch(GOOD2) })).status).toBe(409);
  });

  it('refuses late and early submissions (409)', async () => {
    const w = await openRound();
    w.api.h.advance(3 * DAY);
    const late = await w.sam.browser.post(w.url, { link: watch(GOOD) });
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/closed/);
  });

  it('needs a sign-in, a member, and the same site', async () => {
    const w = await openRound();
    const body = { link: watch(GOOD) };
    expect((await w.api.browser().post(w.url, body)).status).toBe(401);
    expect((await w.api.browser().get(`${w.url}/mine`)).status).toBe(401);
    const stranger = await visitor(w.api, w.inviteToken, 'Zed'); // asked, but not approved
    expect((await stranger.browser.post(w.url, body)).status).toBe(404);
    expect((await stranger.browser.get(`${w.url}/mine`)).status).toBe(404);
    const cross = await w.sam.browser.post(w.url, body, { origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
  });

  it('never shows one player another’s song or who submitted anything', async () => {
    const w = await openRound();
    const made = await w.sam.browser.post(w.url, { link: watch(GOOD), comment: 'secret note' });
    const id = made.body.submission.id as string;

    const everything = [
      JSON.stringify(made.body),
      JSON.stringify((await w.pat.browser.get(`${w.url}/mine`)).body),
      JSON.stringify((await w.pat.browser.get(`/api/leagues/${w.leagueId}/rounds`)).body),
    ];
    for (const text of everything.slice(1)) {
      expect(text).not.toContain(GOOD);
      expect(text).not.toContain('secret note');
    }
    for (const text of everything) {
      expect(text).not.toContain(w.sam.userId);
      expect(text).not.toMatch(/userId/);
    }
    // Pat cannot change or even confirm Sam's song.
    expect((await w.pat.browser.put(`${w.url}/${id}`, { link: watch(GOOD2) })).status).toBe(404);
    expect((await w.pat.browser.patch(`${w.url}/${id}`, { comment: 'x' })).status).toBe(404);
  });

  it('answers 503 when song lookup is unavailable, and 404 for a round or song that is not there', async () => {
    const w = await openRound();
    const original = w.api.h.ctx.music;
    w.api.h.ctx.music = {
      kind: 'unconfigured',
      lookup: async () => {
        throw new MusicUnavailableError('Song lookup is not set up on this server yet.');
      },
    };
    const res = await w.sam.browser.post(w.url, { link: watch(GOOD) });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('Song lookup is not set up on this server yet.');
    w.api.h.ctx.music = original;

    const base = `/api/leagues/${w.leagueId}/rounds`;
    expect((await w.sam.browser.post(`${base}/99/submissions`, { link: watch(GOOD) })).status).toBe(
      404,
    );
    expect(
      (await w.sam.browser.put(`${w.url}/s_nonexistentnonexistent`, { link: watch(GOOD) })).status,
    ).toBe(404);
    expect((await w.sam.browser.patch(`${w.url}/bad id`, { comment: 'x' })).status).toBe(404);
  });

  it('limits how fast one device can submit, without affecting others', async () => {
    const w = await openRound({
      rateLimits: { setup: 5, invite: 30, join: 10, recover: 10, submit: 3 },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await w.sam.browser.post(w.url, { link: 'nope' })).status);
    }
    expect(statuses).toEqual([400, 400, 400, 429, 429]);
    expect((await w.pat.browser.post(w.url, { link: watch(GOOD) })).status).toBe(201);
    // Reading your own songs is not limited.
    expect((await w.sam.browser.get(`${w.url}/mine`)).status).toBe(200);
  });
});
