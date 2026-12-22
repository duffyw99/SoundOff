import { describe, expect, it } from 'vitest';
import {
  ballotProgress,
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
    expect(voterLimits({ ...withDown, downvotePool: 40 }, 4)).toMatchObject({ downCap: 10 });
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

describe('submitting when no more points can be given (FR-7.15)', () => {
  const fin = (input: unknown, list: ReturnType<typeof songs>, s: typeof settings = settings) =>
    checkBallot(input, list, s, 'final');
  // Pool 10, cap 5, one down point: the league from the bug report.
  const oneDown = { upvotePool: 10, perSongCap: 5, downvotesEnabled: true, downvotePool: 1 };

  it('lets a 3-player league submit when both songs are at the cap and the down point has nowhere to go', () => {
    // Two songs to score. 5 + 5 uses the up pool, and neither song can take a down point as well.
    const r = fin({ o1: { up: 5 }, o2: { up: 5 } }, songs(2, 1), oneDown);
    expect(r).toMatchObject({ ok: true, spentUp: 10, unspentUp: 0, unspentDown: 1 });
  });

  it('does not raise the league’s cap to make that possible', () => {
    expect(voterLimits(oneDown, 2)).toMatchObject({ upCap: 5, downCap: 5 });
    expect(codes(fin({ o1: { up: 6 }, o2: { up: 4 } }, songs(2, 1), oneDown))).toEqual([
      'over-cap',
    ]);
  });

  it('still asks for more while any song could take it', () => {
    // 5 + 4: the second song can take another up point.
    const r = fin({ o1: { up: 5 }, o2: { up: 4 } }, songs(2, 1), oneDown);
    expect(codes(r)).toEqual(['unspent']);
    expect(!r.ok && r.problems[0]?.message).toContain('1 up point and 1 down point');
  });

  it('asks for the down point while a song with no up points could take it', () => {
    // Three songs: two at the cap with up points, the third untouched can take the down point.
    const r = fin({ o1: { up: 5 }, o2: { up: 5 } }, songs(3, 1), oneDown);
    expect(codes(r)).toEqual(['unspent']);
    expect(fin({ o1: { up: 5 }, o2: { up: 5 }, o3: { down: 1 } }, songs(3, 1), oneDown).ok).toBe(
      true,
    );
  });

  it('is finished when every song is at its up cap, at its down cap, or the voter’s own', () => {
    const s = { upvotePool: 4, perSongCap: 2, downvotesEnabled: true, downvotePool: 3 };
    // Voter has songs o1..o3 to score and m1 of their own. Up 2 + 2 (pool spent), then a down
    // point on o3 at its cap of 1 leaves 2 down points with nowhere to go... except o3's cap here
    // is the formula's max(2, ceil(3/3)) = 2, so it can take one more.
    expect(codes(fin({ o1: { up: 2 }, o2: { up: 2 }, o3: { down: 1 } }, songs(3, 1), s))).toEqual([
      'unspent',
    ]);
    expect(fin({ o1: { up: 2 }, o2: { up: 2 }, o3: { down: 2 } }, songs(3, 1), s)).toMatchObject({
      ok: true,
      unspentDown: 1,
    });
  });

  it('a voter may waste a pool by choosing: that is finished too', () => {
    // A down point on one song and the cap on the other leaves up points that cannot be placed.
    const r = fin({ o1: { down: 1 }, o2: { up: 5 } }, songs(2, 1), oneDown);
    expect(r).toMatchObject({ ok: true, unspentUp: 5, unspentDown: 0 });
  });

  it('still refuses every other problem first', () => {
    const r = fin({ o1: { up: 6 }, o2: { up: 5 } }, songs(2, 1), oneDown);
    expect(codes(r)).toContain('over-cap');
    expect(codes(r)).not.toContain('unspent');
  });

  it('still lets a voter with nothing to score submit nothing', () => {
    expect(fin({}, songs(0, 2), oneDown).ok).toBe(true);
  });
});

describe('ballotProgress', () => {
  const limits = voterLimits(settings, 2);
  const e = (up: number, down = 0) => ({ up, down, comment: null });

  it('counts what is spent and left', () => {
    expect(ballotProgress({ o1: e(3) }, songs(2, 1), limits)).toMatchObject({
      spentUp: 3,
      unspentUp: 7,
      spentDown: 0,
      canGiveMore: true,
    });
  });

  it('cannot give more once every song is at its cap or the pool is empty', () => {
    expect(ballotProgress({ o1: e(5), o2: e(5) }, songs(2, 1), limits).canGiveMore).toBe(false);
    expect(ballotProgress({ o1: e(5), o2: e(4) }, songs(2, 1), limits).canGiveMore).toBe(true);
  });

  it('never counts the voter’s own songs as room', () => {
    // Only their own songs: nothing can be given.
    expect(ballotProgress({}, songs(0, 3), voterLimits(settings, 0)).canGiveMore).toBe(false);
    // One song to score, already full; their own song is empty but does not count.
    expect(ballotProgress({ o1: e(10) }, songs(1, 1), voterLimits(settings, 1)).canGiveMore).toBe(
      false,
    );
  });
});
