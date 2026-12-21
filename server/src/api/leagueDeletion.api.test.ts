import { describe, expect, it } from 'vitest';
import { makeApi, ownerWithLeague, visitor } from './testkit';

describe('deleting a league over the API', () => {
  it('lets an admin delete it with the league name, and members then find nothing', async () => {
    const api = makeApi();
    const { owner, leagueId, inviteToken } = await ownerWithLeague(api);
    const sam = await visitor(api, inviteToken, 'Sam');
    await owner.post(`/api/leagues/${leagueId}/requests/${sam.userId}/approve`);

    expect((await sam.browser.delete(`/api/leagues/${leagueId}`, { name: 'x' })).status).toBe(403);
    expect((await owner.delete(`/api/leagues/${leagueId}`, { name: 'wrong' })).status).toBe(400);
    expect((await owner.delete(`/api/leagues/${leagueId}`)).status).toBe(400);
    expect((await owner.get(`/api/leagues/${leagueId}`)).status).toBe(200);

    const gone = await owner.delete(`/api/leagues/${leagueId}`, { name: 'Friday Picks' });
    expect(gone.status).toBe(200);
    expect((await owner.get(`/api/leagues/${leagueId}`)).status).toBe(404);
    expect((await sam.browser.get(`/api/leagues/${leagueId}`)).status).toBe(404);
    expect((await api.browser().get(`/api/invites/${inviteToken}`)).status).toBe(404);
  });

  it('answers a signed-out caller with 401', async () => {
    const api = makeApi();
    const { leagueId } = await ownerWithLeague(api);
    expect(
      (await api.browser().delete(`/api/leagues/${leagueId}`, { name: 'Friday Picks' })).status,
    ).toBe(401);
  });
});
