import { describe, expect, it } from 'vitest';
import { FAKE_VIDEOS } from '../music/fake';
import { DAY } from '../domain/testkit';
import { makeApi, ownerWithLeague, visitor, type Browser } from './testkit';

/**
 * The anonymity matrix (NFR-1, rule 1): for every phase and every kind of person, what every
 * route that can carry song data returns, checked as the raw text that goes over the wire.
 */

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const SAM_SONG = FAKE_VIDEOS.good;
const PAT_SONG = FAKE_VIDEOS.good2;
const SAM_NOTE = 'note-from-sam-0001';
const PAT_NOTE = 'note-from-pat-0002';

interface Person {
  name: string;
  browser: Browser;
  userId: string;
}

async function world(commentVisibility: 'anonymous' | 'hidden') {
  const api = makeApi();
  const base = await ownerWithLeague(api);
  const leagueId = base.leagueId;
  await base.owner.patch(`/api/leagues/${leagueId}`, { settings: { commentVisibility } });

  const join = async (name: string, role?: 'admin') => {
    const v = await visitor(api, base.inviteToken, name);
    await base.owner.post(`/api/leagues/${leagueId}/requests/${v.userId}/approve`);
    if (role) await base.owner.put(`/api/leagues/${leagueId}/members/${v.userId}/role`, { role });
    return { name, browser: v.browser, userId: v.userId } satisfies Person;
  };
  const owner: Person = { name: 'Olivia', browser: base.owner, userId: base.ownerId };
  const admin = await join('Adriana-Admin', 'admin');
  const member = await join('Marcus-Member');
  const sam = await join('Samuel-Submitter');
  const pat = await join('Patricia-Submitter');
  const pending = await visitor(api, base.inviteToken, 'Zed-Pending'); // asked, never approved
  const signedOut = api.browser();

  await base.owner.post(`/api/leagues/${leagueId}/launch`, {
    startsAt: new Date(api.h.nowMs + DAY).toISOString(),
  });
  const url = `/api/leagues/${leagueId}/rounds/1`;
  return { api, leagueId, url, owner, admin, member, sam, pat, pending, signedOut };
}
type World = Awaited<ReturnType<typeof world>>;

/** Everything one person gets from every route that can carry song data, as text. */
async function readEverything(w: World, who: Person) {
  const songs = await who.browser.get(`${w.url}/songs`);
  const mine = await who.browser.get(`${w.url}/submissions/mine`);
  const rounds = await who.browser.get(`/api/leagues/${w.leagueId}/rounds`);
  const playlist = await who.browser.get(`${w.url}/playlist`);
  const ballot = await who.browser.get(`${w.url}/ballot`);
  const results = await who.browser.get(`${w.url}/results`);
  const standings = await who.browser.get(`/api/leagues/${w.leagueId}/standings`);
  return {
    songs,
    mine,
    rounds,
    playlist,
    ballot,
    results,
    standings,
    text: [songs, mine, rounds, playlist, ballot, results, standings]
      .map((r) => JSON.stringify(r.body))
      .join('\n'),
  };
}

const everyone = (w: World) => [w.owner, w.admin, w.member, w.sam, w.pat];
const OTHER_PEOPLE_IDS = (w: World) => everyone(w).map((p) => p.userId);
const PEOPLE_NAMES = [
  'Adriana-Admin',
  'Marcus-Member',
  'Samuel-Submitter',
  'Patricia-Submitter',
  'Olivia',
];

describe.each(['anonymous', 'hidden'] as const)(
  'anonymity matrix (comments %s)',
  (commentVisibility) => {
    async function playRound() {
      const w = await world(commentVisibility);
      // Round 1 opens a day after launch and takes submissions for three days.
      w.api.h.advance(DAY + 60 * 60 * 1000);
      const sam = await w.sam.browser.post(`${w.url}/submissions`, {
        link: watch(SAM_SONG.id),
        comment: SAM_NOTE,
      });
      const pat = await w.pat.browser.post(`${w.url}/submissions`, {
        link: watch(PAT_SONG.id),
        comment: PAT_NOTE,
      });
      expect([sam.status, pat.status]).toEqual([201, 201]);
      return w;
    }

    it('is closed to anyone who is not a member, in every phase', async () => {
      const w = await world(commentVisibility);
      for (const step of [0, DAY + 3_600_000, 3 * DAY, 4 * DAY]) {
        w.api.h.advance(step);
        for (const route of ['songs', 'submissions/mine', 'playlist', 'ballot', 'results']) {
          expect((await w.pending.browser.get(`${w.url}/${route}`)).status).toBe(404);
          expect((await w.signedOut.get(`${w.url}/${route}`)).status).toBe(401);
        }
        const standings = `/api/leagues/${w.leagueId}/standings`;
        expect((await w.pending.browser.get(standings)).status).toBe(404);
        expect((await w.signedOut.get(standings)).status).toBe(401);
        for (const recompute of [
          `${w.url}/results/recompute`,
          `/api/leagues/${w.leagueId}/results/recompute`,
        ]) {
          expect((await w.pending.browser.post(recompute)).status).toBe(404);
          expect((await w.signedOut.post(recompute)).status).toBe(401);
          expect((await w.member.browser.post(recompute)).status).toBe(403);
        }
      }
    });

    it('while submissions are open, shows each person only their own songs, and admins and the owner nothing more', async () => {
      const w = await playRound();
      const seen = new Map<string, Awaited<ReturnType<typeof readEverything>>>();
      for (const p of everyone(w)) seen.set(p.name, await readEverything(w, p));

      for (const p of [w.owner, w.admin, w.member]) {
        const r = seen.get(p.name)!;
        expect(r.songs.body).toEqual({ phase: 'submission', songs: [] });
        expect(r.mine.body.submissions).toEqual([]);
        for (const secret of [
          SAM_SONG.id,
          PAT_SONG.id,
          SAM_NOTE,
          PAT_NOTE,
          SAM_SONG.snippet?.title ?? '',
          ...PEOPLE_NAMES.slice(2),
          ...OTHER_PEOPLE_IDS(w),
        ]) {
          expect(r.text, `${p.name} must not see ${secret}`).not.toContain(secret);
        }
      }

      const sam = seen.get(w.sam.name)!;
      expect(sam.songs.body.songs.map((s: { trackId: string }) => s.trackId)).toEqual([
        SAM_SONG.id,
      ]);
      expect(sam.text).toContain(SAM_NOTE);
      for (const secret of [PAT_SONG.id, PAT_NOTE, w.pat.userId, w.sam.userId]) {
        expect(sam.text).not.toContain(secret);
      }
      const pat = seen.get(w.pat.name)!;
      expect(pat.text).not.toContain(SAM_SONG.id);
      expect(pat.text).not.toContain(SAM_NOTE);
    });

    it('during voting, shows every song with no submitter to anyone, admins and the owner included', async () => {
      const w = await playRound();
      w.api.h.advance(3 * DAY);
      const outputs = new Map<string, Awaited<ReturnType<typeof readEverything>>>();
      for (const p of everyone(w)) outputs.set(p.name, await readEverything(w, p));

      for (const p of everyone(w)) {
        const r = outputs.get(p.name)!;
        expect(r.songs.body.phase).toBe('voting');
        expect(r.songs.body.songs.map((s: { trackId: string }) => s.trackId).sort()).toEqual(
          [PAT_SONG.id, SAM_SONG.id].sort(),
        );
        for (const id of OTHER_PEOPLE_IDS(w))
          expect(r.text, `${p.name} sees an ID`).not.toContain(id);
        for (const name of PEOPLE_NAMES)
          expect(r.text, `${p.name} sees ${name}`).not.toContain(name);
        expect(r.text).not.toMatch(/submitter|userId/i);
      }

      // The playlist is one order for everyone, and names nobody.
      const order = (p: Person) =>
        outputs.get(p.name)!.playlist.body.tracks.map((t: { trackId: string }) => t.trackId);
      for (const p of everyone(w)) expect(order(p)).toEqual(order(w.member));
      expect(order(w.member).slice().sort()).toEqual([PAT_SONG.id, SAM_SONG.id].sort());
      // Songs come in that same order, for every viewer.
      for (const p of everyone(w)) {
        expect(
          outputs.get(p.name)!.songs.body.songs.map((s: { trackId: string }) => s.trackId),
        ).toEqual(order(w.member));
      }

      // Whoever submitted nothing sees the same thing, whether they are an admin, the owner or neither.
      // (Each person gets their own shuffle, so compare the songs without regard to order.)
      const byId = (body: { songs: { id: string }[] }) => ({
        ...body,
        songs: [...body.songs].sort((a, b) => a.id.localeCompare(b.id)),
      });
      const baseline = byId(outputs.get(w.member.name)!.songs.body);
      expect(byId(outputs.get(w.owner.name)!.songs.body)).toEqual(baseline);
      expect(byId(outputs.get(w.admin.name)!.songs.body)).toEqual(baseline);

      const mineOf = (p: Person) =>
        outputs
          .get(p.name)!
          .songs.body.songs.filter((s: { mine: boolean }) => s.mine)
          .map((s: { trackId: string }) => s.trackId);
      expect(mineOf(w.sam)).toEqual([SAM_SONG.id]);
      expect(mineOf(w.pat)).toEqual([PAT_SONG.id]);
      expect(mineOf(w.member)).toEqual([]);

      // Comments follow the league's setting. A player's own comment is always theirs to see.
      const text = (p: Person) =>
        outputs.get(p.name)!.songs.body.songs.map((s: { comment: string | null }) => s.comment);
      if (commentVisibility === 'anonymous') {
        expect(text(w.member).sort()).toEqual([PAT_NOTE, SAM_NOTE]);
      } else {
        expect(text(w.member)).toEqual([null, null]);
        expect(text(w.owner)).toEqual([null, null]);
        expect(text(w.admin)).toEqual([null, null]);
        expect(JSON.stringify(outputs.get(w.sam.name)!.songs.body)).toContain(SAM_NOTE);
        expect(JSON.stringify(outputs.get(w.sam.name)!.songs.body)).not.toContain(PAT_NOTE);
      }
    });

    it('keeps results closed to everyone, admins and the owner included, until the reveal, then opens them to members only', async () => {
      const w = await playRound();
      for (const step of [0, 3 * DAY]) {
        w.api.h.advance(step);
        for (const p of everyone(w)) {
          const r = await p.browser.get(`${w.url}/results`);
          expect(r.status, `${p.name} before the reveal`).toBe(409);
          expect(JSON.stringify(r.body)).not.toMatch(/Samuel|Patricia|userId|score/);
          const s = await p.browser.get(`/api/leagues/${w.leagueId}/standings`);
          expect(s.status).toBe(200);
          expect(s.body).toMatchObject({ revealedRounds: 0, entries: [], champions: [] });
        }
      }
      w.api.h.advance(4 * DAY); // revealed
      for (const p of everyone(w)) {
        const r = await p.browser.get(`${w.url}/results`);
        expect(r.status, `${p.name} after the reveal`).toBe(200);
        const names = r.body.players.map((x: { displayName: string }) => x.displayName).sort();
        expect(names).toEqual(['Patricia-Submitter', 'Samuel-Submitter']);
      }
      expect((await w.pending.browser.get(`${w.url}/results`)).status).toBe(404);
      expect((await w.signedOut.get(`${w.url}/results`)).status).toBe(401);
    });

    it('keeps every ballot private to the person who cast it, in every phase', async () => {
      const w = await playRound();
      w.api.h.advance(3 * DAY);
      const tracks = (await w.sam.browser.get(`${w.url}/playlist`)).body.tracks;
      const theirs = tracks.find((t: { mine: boolean }) => !t.mine).id as string;
      const SECRET = 'ballot-note-sam-0003';

      // Sam is one of two submitters, so one song to score: every point goes on it.
      const saved = await w.sam.browser.put(`${w.url}/ballot`, {
        votes: { [theirs]: { up: 4, comment: SECRET } },
      });
      expect(saved.status).toBe(200);
      const done = await w.sam.browser.post(`${w.url}/ballot/submit`, {
        votes: { [theirs]: { up: 10, comment: SECRET } },
      });
      expect(done.status).toBe(200);

      for (const step of [0, 4 * DAY]) {
        w.api.h.advance(step);
        const revealed = step > 0;
        for (const p of [w.owner, w.admin, w.member, w.pat]) {
          const r = await p.browser.get(`${w.url}/ballot`);
          expect(r.status).toBe(200);
          expect(r.body.ballot).toBeNull();
          expect(JSON.stringify(r.body)).not.toContain(SECRET);
          const all = await readEverything(w, p);
          // Once results exist, what each voter gave and said is part of them (FR-9.8), and
          // nowhere else. Before that it is in nobody's response.
          const { results, text: _unused, ...others } = all;
          void _unused;
          expect(JSON.stringify(others)).not.toContain(SECRET);
          expect(JSON.stringify(results.body).includes(SECRET)).toBe(revealed);
        }
        const mine = await w.sam.browser.get(`${w.url}/ballot`);
        expect(JSON.stringify(mine.body)).toContain(SECRET);
      }
    });

    it('after the reveal, shows who picked what, with every comment', async () => {
      const w = await playRound();
      w.api.h.advance(7 * DAY);
      const r = await readEverything(w, w.member);
      expect(r.songs.body.phase).toBe('revealed');
      const bySong = Object.fromEntries(
        r.songs.body.songs.map(
          (s: {
            trackId: string;
            submitter: { id: string; displayName: string };
            comment: string;
          }) => [s.trackId, s],
        ),
      );
      expect(bySong[SAM_SONG.id].submitter).toEqual({
        id: w.sam.userId,
        displayName: 'Samuel-Submitter',
      });
      expect(bySong[PAT_SONG.id].submitter).toEqual({
        id: w.pat.userId,
        displayName: 'Patricia-Submitter',
      });
      expect(bySong[SAM_SONG.id].comment).toBe(SAM_NOTE);
      expect(bySong[PAT_SONG.id].comment).toBe(PAT_NOTE);
    });

    it('never gives song data to the round listing, in any phase', async () => {
      const w = await playRound();
      for (const step of [0, 3 * DAY, 4 * DAY]) {
        w.api.h.advance(step);
        for (const p of everyone(w)) {
          const text = JSON.stringify(
            (await p.browser.get(`/api/leagues/${w.leagueId}/rounds`)).body,
          );
          for (const secret of [SAM_SONG.id, PAT_SONG.id, SAM_NOTE, PAT_NOTE]) {
            expect(text).not.toContain(secret);
          }
        }
      }
    });

    it('does not let anyone act on, or learn about, someone else’s song', async () => {
      const w = await playRound();
      const id = (await w.sam.browser.get(`${w.url}/submissions/mine`)).body.submissions[0]
        .id as string;
      for (const p of [w.owner, w.admin, w.member, w.pat]) {
        expect(
          (await p.browser.put(`${w.url}/submissions/${id}`, { link: watch(PAT_SONG.id) })).status,
        ).toBe(404);
        expect(
          (await p.browser.patch(`${w.url}/submissions/${id}`, { comment: 'hijack' })).status,
        ).toBe(404);
      }
    });

    it('previews reveal nothing about other people’s songs beyond “taken”', async () => {
      const w = await playRound();
      const taken = await w.member.browser.post(`${w.url}/submissions/preview`, {
        link: watch(SAM_SONG.id),
      });
      expect(taken.status).toBe(409);
      const fresh = await w.member.browser.post(`${w.url}/submissions/preview`, {
        link: watch(FAKE_VIDEOS.unlisted.id),
      });
      expect(fresh.status).toBe(200);
      for (const text of [JSON.stringify(taken.body), JSON.stringify(fresh.body)]) {
        for (const secret of [...PEOPLE_NAMES, ...OTHER_PEOPLE_IDS(w), SAM_NOTE, PAT_NOTE]) {
          expect(text).not.toContain(secret);
        }
      }
      // A preview is not a submission.
      expect((await w.member.browser.get(`${w.url}/submissions/mine`)).body.submissions).toEqual(
        [],
      );
    });

    it('does not reveal through a refusal who holds a song, beyond that it is taken', async () => {
      const w = await playRound();
      const dup = await w.member.browser.post(`${w.url}/submissions`, { link: watch(SAM_SONG.id) });
      expect(dup.status).toBe(409);
      const text = JSON.stringify(dup.body);
      for (const name of PEOPLE_NAMES) expect(text).not.toContain(name);
      for (const id of OTHER_PEOPLE_IDS(w)) expect(text).not.toContain(id);
    });
  },
);
