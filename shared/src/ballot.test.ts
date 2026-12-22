import { describe, expect, it } from 'vitest';
import {
  checkBallot,
  seededOrder,
  voterLimits,
  type BallotSettings,
  type BallotSong,
} from './ballot';
import { COMMENT_MAX_LENGTH } from './submissions';

const settings: BallotSettings = {
  upvotePool: 10,
  perSongCap: 5,
  downvotesEnabled: false,
  downvotePool: 0,
};
const withDown: BallotSettings = { ...settings, downvotesEnabled: true, downvotePool: 4 };

/** `n` songs by other people, plus `mine` of the voter's own. */
const songs = (n: number, mine = 0): BallotSong[] => [
  ...Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, mine: false })),
  ...Array.from({ length: mine }, (_, i) => ({ id: `m${i + 1}`, mine: true })),
];

const codes = (result: ReturnType<typeof checkBallot>) =>
  result.ok ? [] : result.problems.map((p) => p.code);

describe('seededOrder', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `s_${i}`);

  it('gives the same order for the same songs and seed, whatever order they come in', () => {
    const a = seededOrder(ids, 'league:1');
    expect(seededOrder([...ids].reverse(), 'league:1')).toEqual(a);
    expect(
      seededOrder(
        [...ids].sort(() => 0.5 - Math.random()),
        'league:1',
      ),
    ).toEqual(a);
  });

  it('keeps every song exactly once', () => {
    expect([...seededOrder(ids, 'x')].sort()).toEqual([...ids].sort());
  });

  it('is not the sorted or the given order, and differs with the seed', () => {
    expect(seededOrder(ids, 'a')).not.toEqual(ids);
    expect(seededOrder(ids, 'a')).not.toEqual(seededOrder(ids, 'b'));
  });

  it('does not change its input and copes with 0 and 1 songs', () => {
    const copy = [...ids];
    seededOrder(copy, 'a');
    expect(copy).toEqual(ids);
    expect(seededOrder([], 'a')).toEqual([]);
    expect(seededOrder(['only'], 'a')).toEqual(['only']);
  });

  it('mixes: across many seeds each song lands in every position', () => {
    const first = new Set<string>();
    for (let i = 0; i < 200; i++) first.add(seededOrder(['a', 'b', 'c'], `seed${i}`)[0] as string);
    expect(first.size).toBe(3);
  });
});

describe('voterLimits', () => {
  it('uses the admin cap when it is big enough, and raises it when it is not', () => {
    expect(voterLimits(settings, 9)).toMatchObject({ upCap: 5, votable: 9 });
    expect(voterLimits(settings, 1)).toMatchObject({ upCap: 10 });
    expect(voterLimits(settings, 2)).toMatchObject({ upCap: 5 });
  });

  it('a player with several songs has fewer songs to score, so a higher cap', () => {
    // 3 players with 2 songs each: 6 songs, a voter scores 4. Pool 10, cap 2 -> ceil(10/4)=3.
    expect(voterLimits({ ...settings, perSongCap: 2 }, 4).upCap).toBe(3);
    expect(voterLimits({ ...settings, perSongCap: 2 }, 6).upCap).toBe(2);
  });

  it('applies the same raise to down points, and zero when downvotes are off', () => {
    // The cap formula can exceed the pool; the pool still bounds the total.
    expect(voterLimits(withDown, 1)).toMatchObject({ downPool: 4, downCap: 5 });
    // 4 songs: the formula gives 10, but 10 up (cap 5) + 40 down (cap 10) need 6 songs, so the
    // caps rise until one song holds the up points and three hold the down points.
    expect(voterLimits({ ...withDown, downvotePool: 40 }, 4)).toMatchObject({
      upCap: 10,
      downCap: 14,
    });
    expect(voterLimits(withDown, 10)).toMatchObject({ downCap: 5 });
    expect(voterLimits(settings, 5)).toMatchObject({ downPool: 0, downCap: 0 });
    expect(voterLimits({ ...settings, downvotePool: 7 }, 5).downPool).toBe(0);
  });

  it('has nothing to score when every song is the voter’s own', () => {
    expect(voterLimits(settings, 0)).toMatchObject({ votable: 0, upCap: 0, downCap: 0 });
  });
});

/** Most tests care about the rules other than "spend everything", so they check as a draft. */
const check = (
  input: unknown,
  list: ReturnType<typeof songs>,
  s: typeof settings,
  mode: 'draft' | 'final' = 'draft',
) => checkBallot(input, list, s, mode);

describe('checkBallot: good ballots', () => {
  it('accepts points within the pool and caps, and says what is left', () => {
    const r = check({ o1: { up: 5 }, o2: { up: 3, comment: ' nice ' } }, songs(4, 1), settings);
    expect(r).toMatchObject({ ok: true, spentUp: 8, unspentUp: 2, unspentDown: 0 });
    expect(r.ok && r.votes).toEqual({
      o1: { up: 5, down: 0, comment: null },
      o2: { up: 3, down: 0, comment: 'nice' },
    });
  });

  it('an empty ballot is fine: nothing is spent and everything is left', () => {
    expect(check({}, songs(4), settings)).toMatchObject({
      ok: true,
      votes: {},
      spentUp: 0,
      unspentUp: 10,
    });
  });

  it('spending the whole pool leaves nothing', () => {
    const r = check({ o1: { up: 5 }, o2: { up: 5 } }, songs(3), settings);
    expect(r).toMatchObject({ ok: true, unspentUp: 0 });
  });

  it('keeps a comment on a song with no points, and drops songs with nothing at all', () => {
    const r = check(
      { o1: { comment: 'hm' }, o2: {}, o3: { up: 0, down: 0, comment: '  ' } },
      songs(3),
      settings,
    );
    expect(r.ok && r.votes).toEqual({ o1: { up: 0, down: 0, comment: 'hm' } });
  });

  it('accepts down points when the league uses them', () => {
    const r = check({ o1: { down: 2 }, o2: { up: 5 } }, songs(5), withDown);
    expect(r).toMatchObject({ ok: true, spentDown: 2, unspentDown: 2 });
  });

  it('the raised cap lets one voter put the whole pool on the only song they may score', () => {
    // Exactly three players with one song each: a voter scores 2. Pool 10, cap 3 -> raised to 5.
    expect(
      check({ o1: { up: 5 }, o2: { up: 5 } }, songs(2, 1), { ...settings, perSongCap: 3 }).ok,
    ).toBe(true);
    // One song to score: the cap rises to the whole pool.
    expect(check({ o1: { up: 10 } }, songs(1, 1), settings).ok).toBe(true);
  });

  it('no songs to score: only an empty ballot makes sense', () => {
    expect(check({}, songs(0, 2), settings)).toMatchObject({ ok: true, unspentUp: 10 });
    expect(codes(check({ m1: { up: 1 } }, songs(0, 2), settings))).toEqual(['own-song']);
  });
});

describe('checkBallot: refused ballots', () => {
  it('refuses points or a comment on the voter’s own song, and unknown songs', () => {
    expect(codes(check({ m1: { up: 1 } }, songs(3, 1), settings))).toEqual(['own-song']);
    expect(codes(check({ m1: { comment: 'me' } }, songs(3, 1), settings))).toEqual(['own-song']);
    expect(codes(check({ nope: { up: 1 } }, songs(3), settings))).toEqual(['unknown-song']);
  });

  it('refuses a song over its cap', () => {
    expect(codes(check({ o1: { up: 6 } }, songs(4), settings))).toEqual(['over-cap']);
    expect(codes(check({ o1: { down: 6 } }, songs(4), { ...withDown, downvotePool: 8 }))).toEqual([
      'over-cap',
    ]);
  });

  it('refuses a pool overspent across songs, up and down separately', () => {
    expect(
      codes(check({ o1: { up: 5 }, o2: { up: 5 }, o3: { up: 1 } }, songs(4), settings)),
    ).toEqual(['over-pool']);
    expect(
      codes(
        check({ o1: { down: 3 }, o2: { down: 2 } }, songs(4), {
          ...withDown,
          downvotePool: 4,
          perSongCap: 3,
        }),
      ),
    ).toEqual(['over-pool']);
  });

  it('refuses both directions on one song', () => {
    expect(codes(check({ o1: { up: 1, down: 1 } }, songs(4), withDown))).toEqual([
      'both-directions',
    ]);
  });

  it('refuses down points when the league does not use them', () => {
    expect(codes(check({ o1: { down: 1 } }, songs(4), settings))).toEqual(['downvotes-off']);
  });

  it.each([-1, 1.5, '3', null, NaN, Infinity, true])('refuses %p as a number of points', (bad) => {
    expect(codes(check({ o1: { up: bad } }, songs(4), settings))).toEqual(['not-whole']);
  });

  it('refuses a comment that is too long, or not text', () => {
    expect(
      codes(check({ o1: { comment: 'a'.repeat(COMMENT_MAX_LENGTH + 1) } }, songs(4), settings)),
    ).toEqual(['comment']);
    expect(codes(check({ o1: { comment: 5 } }, songs(4), settings))).toEqual(['comment']);
  });

  it.each([null, undefined, 5, 'x', []])('refuses %p instead of a set of votes', (bad) => {
    expect(codes(check(bad, songs(4), settings))).toEqual(['shape']);
  });

  it('refuses an entry that is not an object', () => {
    expect(codes(check({ o1: 3 }, songs(4), settings))).toEqual(['shape']);
    expect(codes(check({ o1: null }, songs(4), settings))).toEqual(['shape']);
  });

  it('reports every problem at once, with the song each belongs to', () => {
    const r = check({ m1: { up: 1 }, o1: { up: 9 }, zzz: { up: 1 } }, songs(4, 1), settings);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems.map((p) => [p.code, p.songId])).toEqual([
      ['own-song', 'm1'],
      ['over-cap', 'o1'],
      ['unknown-song', 'zzz'],
    ]);
  });

  it('stops listing after a reasonable number of problems', () => {
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`x${i}`, { up: 1 }]));
    const r = check(many, songs(3), settings);
    expect(!r.ok && r.problems.length).toBeLessThanOrEqual(25);
  });

  it('does not treat prototype keys as songs', () => {
    expect(codes(check(JSON.parse('{"__proto__":{"up":1}}'), songs(3), settings))).toEqual([
      'unknown-song',
    ]);
    expect(codes(check({ constructor: { up: 1 } }, songs(3), settings))).toEqual(['unknown-song']);
  });
});

describe('final ballots: every point must be spent (FR-7.15)', () => {
  const fin = (input: unknown, list: ReturnType<typeof songs>, s: typeof settings = settings) =>
    checkBallot(input, list, s, 'final');

  it('accepts a ballot that spends the whole pool', () => {
    expect(fin({ o1: { up: 5 }, o2: { up: 5 } }, songs(3))).toMatchObject({
      ok: true,
      unspentUp: 0,
    });
  });

  it('refuses unspent up points, and says how many are left', () => {
    const r = fin({ o1: { up: 5 }, o2: { up: 3 } }, songs(3));
    expect(codes(r)).toEqual(['unspent']);
    expect(!r.ok && r.problems[0]?.message).toContain('2 up points');
  });

  it('refuses an empty ballot, but the same ballot is fine as a draft', () => {
    expect(codes(fin({}, songs(3)))).toEqual(['unspent']);
    expect(check({}, songs(3), settings).ok).toBe(true);
  });

  it('says "1 up point" for one', () => {
    const r = fin({ o1: { up: 5 }, o2: { up: 4 } }, songs(3));
    expect(!r.ok && r.problems[0]?.message).toContain('1 up point left');
  });

  it('with down points, both pools have to be spent', () => {
    // 4 votable songs, up 10 (cap 5) needs 2 songs, down 4 (cap 3) needs 2 songs.
    const ok = { o1: { up: 5 }, o2: { up: 5 }, o3: { down: 3 }, o4: { down: 1 } };
    expect(fin(ok, songs(4), withDown)).toMatchObject({ ok: true, unspentUp: 0, unspentDown: 0 });
    const noDown = { o1: { up: 5 }, o2: { up: 5 } };
    const r = fin(noDown, songs(4), withDown);
    expect(codes(r)).toEqual(['unspent']);
    expect(!r.ok && r.problems[0]?.message).toContain('4 down points');
  });

  it('reports both pools in one message', () => {
    const r = fin({}, songs(4), withDown);
    expect(codes(r)).toEqual(['unspent']);
    expect(!r.ok && r.problems[0]?.message).toMatch(/10 up points and 4 down points/);
  });

  it('other problems are reported without piling an unspent message on top', () => {
    expect(codes(fin({ o1: { up: 6 } }, songs(4)))).toEqual(['over-cap']);
  });

  it('a voter with nothing to score can submit an empty ballot', () => {
    expect(fin({}, songs(0, 2)).ok).toBe(true);
  });

  it('one votable song: only the up pool is required, as it cannot also take down points', () => {
    expect(fin({ o1: { up: 10 } }, songs(1, 1), withDown).ok).toBe(true);
    expect(codes(fin({}, songs(1, 1), withDown))).toEqual(['unspent']);
  });
});

describe('voterLimits: caps are raised so every point can be spent', () => {
  it('raises the up cap when the songs would not hold both pools', () => {
    // 3 votable songs, up 10 and down 4, cap 3: up needs 4 songs, down 2. Must fit in 3.
    const l = voterLimits(
      { upvotePool: 10, perSongCap: 3, downvotesEnabled: true, downvotePool: 4 },
      3,
    );
    const need = Math.ceil(10 / l.upCap) + Math.ceil(4 / l.downCap);
    expect(need).toBeLessThanOrEqual(3);
  });

  it('every limit it sets can be met by a real final ballot', () => {
    for (let votable = 2; votable <= 6; votable++) {
      for (const [up, down, cap] of [
        [10, 4, 3],
        [10, 5, 5],
        [7, 7, 2],
        [3, 3, 1],
      ] as const) {
        const s = { upvotePool: up, perSongCap: cap, downvotesEnabled: true, downvotePool: down };
        const l = voterLimits(s, votable);
        // Greedy fill: up points first, then down points on the songs that are left.
        const votes: Record<string, { up?: number; down?: number }> = {};
        let ups = up;
        let downs = down;
        for (let i = 0; i < votable; i++) {
          const entry: { up?: number; down?: number } = {};
          if (ups > 0) {
            entry.up = Math.min(l.upCap, ups);
            ups -= entry.up;
          } else if (downs > 0) {
            entry.down = Math.min(l.downCap, downs);
            downs -= entry.down;
          }
          votes[`o${i + 1}`] = entry;
        }
        expect(ups + downs, `votable ${votable}, pools ${up}/${down}, cap ${cap}`).toBe(0);
        expect(checkBallot(votes, songs(votable), s, 'final').ok).toBe(true);
      }
    }
  });
});
