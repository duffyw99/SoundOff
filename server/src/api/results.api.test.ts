import { describe, expect, it } from 'vitest';
import { FAKE_VIDEOS } from '../music/fake';
import { DAY } from '../domain/testkit';
import { makeApi, ownerWithLeague, visitor } from './testkit';

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** The owner, Sam and Pat each submit a song and vote. Pat's song wins. Voting has closed. */
async function revealedRound(settings: Record<string, unknown> = {}) {
  const api = makeApi();
  const base = await ownerWithLeague(api);
  const { leagueId, owner } = base;
  if (Object.keys(settings).length > 0) {
    expect((await owner.patch(`/api/leagues/${leagueId}`, { settings })).status).toBe(200);
  }
  const people: Record<string, Awaited<ReturnType<typeof visitor>>> = {};
  for (const name of ['Sam', 'Pat']) {
    const v = await visitor(api, base.inviteToken, name);
    await owner.post(`/api/leagues/${leagueId}/requests/${v.userId}/approve`);
    people[name] = v;
  }
  await owner.post(`/api/leagues/${leagueId}/launch`, {
    startsAt: new Date(api.h.nowMs + DAY).toISOString(),
  });
  const url = `/api/leagues/${leagueId}/rounds/1`;
  api.h.advance(DAY + 3_600_000);
  const who = [
    { name: 'Olivia', id: base.ownerId, b: owner, video: FAKE_VIDEOS.good.id },
    { name: 'Sam', id: people.Sam!.userId, b: people.Sam!.browser, video: FAKE_VIDEOS.good2.id },
    { name: 'Pat', id: people.Pat!.userId, b: people.Pat!.browser, video: FAKE_VIDEOS.unlisted.id },
  ];
  for (const p of who) {
    expect((await p.b.post(`${url}/submissions`, { link: watch(p.video) })).status).toBe(201);
    api.h.advance(1000); // so the order of submission is clear
  }
  api.h.advance(3 * DAY);
  const songOf: Record<string, string> = {};
  for (const p of who) {
    const tracks = (await p.b.get(`${url}/playlist`)).body.tracks as {
      id: string;
      mine: boolean;
    }[];
    songOf[p.name] = tracks.find((t) => t.mine)!.id;
  }
  // Sam's song wins: Olivia and Pat save drafts that give Sam 5 and are finalized at the deadline,
  // and Sam submits 5 to each of the others.
  const draft = async (p: (typeof who)[number], to: Record<string, number>) => {
    const votes = Object.fromEntries(Object.entries(to).map(([n, up]) => [songOf[n]!, { up }]));
    expect((await p.b.put(`${url}/ballot`, { votes })).status).toBe(200);
  };
  await draft(who[0]!, { Sam: 5 });
  await draft(who[2]!, { Sam: 5 });
  const votes = { [songOf.Olivia!]: { up: 5 }, [songOf.Pat!]: { up: 5 } };
  expect((await who[1]!.b.post(`${url}/ballot/submit`, { votes })).status).toBe(200);
  return { api, base, who, url, leagueId, songOf };
}

const reveal = (r: Awaited<ReturnType<typeof revealedRound>>) => r.api.h.advance(4 * DAY);

describe('result routes', () => {
  it('are for signed-in members', async () => {
    const r = await revealedRound();
    reveal(r);
    const signedOut = r.api.browser();
    expect((await signedOut.get(`${r.url}/results`)).status).toBe(401);
    expect((await signedOut.get(`/api/leagues/${r.leagueId}/standings`)).status).toBe(401);
  });

  it('give every member the same results once the round is revealed, and not before', async () => {
    const r = await revealedRound();
    for (const p of r.who) expect((await p.b.get(`${r.url}/results`)).status).toBe(409);
    reveal(r);
    const [a, b, c] = await Promise.all(r.who.map((p) => p.b.get(`${r.url}/results`)));
    expect(a?.status).toBe(200);
    expect(b?.body).toEqual(a?.body);
    expect(c?.body).toEqual(a?.body);
    expect(
      a?.body.players.map((p: { displayName: string; score: number; rank: number }) => [
        p.displayName,
        p.score,
        p.rank,
      ]),
    ).toEqual([
      ['Sam', 10, 1],
      ['Olivia', 5, 2],
      ['Pat', 5, 3],
    ]);
    expect(a?.body.winnerUserId).toBe(r.who[1]!.id);
  });

  it('rank the league, and declare no champion while rounds remain', async () => {
    const r = await revealedRound();
    reveal(r);
    const s = await r.who[0]!.b.get(`/api/leagues/${r.leagueId}/standings`);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ revealedRounds: 1, complete: false, champions: [] });
    // The league has no "earliest submission", so Olivia and Pat, level on everything, share 2nd.
    const ranks = Object.fromEntries(
      s.body.entries.map((e: { displayName: string; rank: number }) => [e.displayName, e.rank]),
    );
    expect(ranks).toEqual({ Sam: 1, Olivia: 2, Pat: 2 });
    expect(s.body.entries[0].displayName).toBe('Sam');
    expect(s.body.rounds).toEqual([{ index: 1, winnerUserId: r.who[1]!.id, winnerName: 'Sam' }]);
  });

  it('declare the champion once the last round is revealed', async () => {
    const r = await revealedRound();
    r.api.h.advance(200 * DAY);
    const s = await r.who[2]!.b.get(`/api/leagues/${r.leagueId}/standings`);
    expect(s.body).toMatchObject({ complete: true, champions: [r.who[1]!.id] });
  });

  it('can be rebuilt by an admin and nobody else', async () => {
    const r = await revealedRound();
    reveal(r);
    const one = `${r.url}/results/recompute`;
    const all = `/api/leagues/${r.leagueId}/results/recompute`;
    expect((await r.who[1]!.b.post(one)).status).toBe(403);
    expect((await r.who[1]!.b.post(all)).status).toBe(403);
    expect((await r.who[0]!.b.post(one)).body).toEqual({ rebuilt: 1 });
    expect((await r.who[0]!.b.post(all)).body).toEqual({ rebuilt: 1 });
    expect(
      (await r.who[0]!.b.post(`/api/leagues/${r.leagueId}/rounds/2/results/recompute`)).status,
    ).toBe(409);
  });
});

describe('King of the Hill, with a winner recorded by the results', () => {
  it('lets the winner choose the theme two rounds on, as soon as the rounds are listed', async () => {
    const r = await revealedRound({ themeStyle: 'kingOfTheHill' });
    reveal(r);
    const [, sam, pat] = r.who;
    // Nobody has asked for the results: listing the rounds is what records the winner.
    const rounds = await sam!.b.get(`/api/leagues/${r.leagueId}/rounds`);
    const third = rounds.body.rounds.find((x: { index: number }) => x.index === 3);
    expect(third).toMatchObject({ canEditTheme: true, winnerMayEditTheme: true });
    const others = await pat!.b.get(`/api/leagues/${r.leagueId}/rounds`);
    expect(others.body.rounds.find((x: { index: number }) => x.index === 3)).toMatchObject({
      canEditTheme: false,
    });
    const set = await sam!.b.patch(`/api/leagues/${r.leagueId}/rounds/3/theme`, {
      title: 'Songs about water',
      description: 'Rivers, rain or the sea.',
    });
    expect(set.status).toBe(200);
    expect(
      (
        await pat!.b.patch(`/api/leagues/${r.leagueId}/rounds/3/theme`, {
          title: 'Mine',
          description: 'x',
        })
      ).status,
    ).toBeGreaterThanOrEqual(403);
  });

  it('records the winner when the theme is set, even if nobody listed the rounds first', async () => {
    const r = await revealedRound({ themeStyle: 'kingOfTheHill' });
    reveal(r);
    const set = await r.who[1]!.b.patch(`/api/leagues/${r.leagueId}/rounds/3/theme`, {
      title: 'Songs about water',
      description: 'Rivers, rain or the sea.',
    });
    expect(set.status).toBe(200);
  });
});
