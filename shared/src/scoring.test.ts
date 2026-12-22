import { describe, expect, it } from 'vitest';
import {
  buildStandings,
  effectiveCap,
  leagueChampions,
  pickWinner,
  scoreRound,
  songNetScore,
  type BallotSettings,
  type RoundOutcome,
  type ScoredBallot,
  type SongResult,
} from './index';

describe('effectiveCap', () => {
  it('uses the admin cap when it is already large enough', () => {
    expect(effectiveCap(10, 100, 20)).toBe(10);
  });

  it('raises the cap so the whole pool can be spent', () => {
    expect(effectiveCap(5, 100, 10)).toBe(10);
  });

  it('rounds up when the pool does not divide evenly', () => {
    expect(effectiveCap(5, 100, 3)).toBe(34);
  });

  it('handles the smallest scoreable round (one votable song)', () => {
    expect(effectiveCap(5, 100, 1)).toBe(100);
  });

  it('rejects invalid inputs', () => {
    expect(() => effectiveCap(5, 100, 0)).toThrow(RangeError);
    expect(() => effectiveCap(5, 100, 1.5)).toThrow(RangeError);
    expect(() => effectiveCap(-1, 100, 3)).toThrow(RangeError);
    expect(() => effectiveCap(5, -1, 3)).toThrow(RangeError);
  });
});

describe('songNetScore', () => {
  it('subtracts downvotes from upvotes', () => {
    expect(songNetScore(30, 10)).toBe(20);
  });

  it('never goes below zero', () => {
    expect(songNetScore(5, 20)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------- results

const base: BallotSettings = {
  upvotePool: 10,
  perSongCap: 5,
  downvotesEnabled: false,
  downvotePool: 0,
};
const e = (up: number, down = 0, comment: string | null = null) => ({ up, down, comment });
const T0 = '2026-01-01T10:00:00.000Z';
const song = (id: string, userId: string, submittedAt = T0) => ({ id, userId, submittedAt });
const by = <T extends { userId: string }>(list: T[], userId: string): T => {
  const found = list.find((x) => x.userId === userId);
  if (!found) throw new Error(`no ${userId}`);
  return found;
};
const songBy = (list: SongResult[], songId: string): SongResult => {
  const found = list.find((x) => x.songId === songId);
  if (!found) throw new Error(`no ${songId}`);
  return found;
};

describe('scoreRound: a three-person round worked out by hand', () => {
  // Each person has one song and two to score, so every cap is max(5, ceil(10 / 2)) = 5 and each
  // song could have scored at most 2 × 5 = 10.
  const songs = [song('sa', 'A'), song('sb', 'B'), song('sc', 'C')];
  const ballots: ScoredBallot[] = [
    { userId: 'A', votes: { sb: e(5), sc: e(5) } },
    { userId: 'B', votes: { sa: e(5), sc: e(5) } },
    { userId: 'C', votes: { sa: e(2), sb: e(1) } }, // a draft finalized at the deadline
  ];
  const r = scoreRound(songs, ballots, base, 'seed');

  it('adds up each song and works out its percentage', () => {
    expect(r.songs.map((s) => [s.songId, s.up, s.score, s.maxScore])).toEqual([
      ['sa', 7, 7, 10],
      ['sb', 6, 6, 10],
      ['sc', 10, 10, 10],
    ]);
    expect(r.songs.map((s) => s.fraction)).toEqual([0.7, 0.6, 1]);
  });

  it('ranks players best first and names the winner', () => {
    expect(r.players.map((p) => [p.userId, p.score, p.rank])).toEqual([
      ['C', 10, 1],
      ['A', 7, 2],
      ['B', 6, 3],
    ]);
    expect(r.leaders).toEqual(['C']);
    expect(r.winnerUserId).toBe('C');
  });

  it('keeps every voter’s points and comment on the song they went to', () => {
    const sa = r.songs[0];
    expect(sa?.awards).toEqual([
      { voterId: 'B', up: 5, down: 0, comment: null },
      { voterId: 'C', up: 2, down: 0, comment: null },
    ]);
  });

  it('is not changed by the order the songs and ballots come in', () => {
    const again = scoreRound([...songs].reverse(), [...ballots].reverse(), base, 'seed');
    expect(again.players).toEqual(r.players);
    expect(again.winnerUserId).toBe('C');
    expect([...again.songs].sort((x, y) => (x.songId < y.songId ? -1 : 1))).toEqual(r.songs);
  });
});

describe('scoreRound: scoring rules', () => {
  it('takes downvotes off a song and never goes below zero (FR-8.1)', () => {
    const s = { ...base, downvotesEnabled: true, downvotePool: 3 };
    const r = scoreRound(
      [song('sa', 'A'), song('sb', 'B'), song('sc', 'C')],
      [
        { userId: 'A', votes: { sb: e(5), sc: e(0, 3) } },
        { userId: 'B', votes: { sa: e(0, 1), sc: e(5) } },
        { userId: 'C', votes: { sa: e(1), sb: e(0, 2) } },
      ],
      s,
      'x',
    );
    // sa: C up 1, B down 1 → 0. sb: A up 5, C down 2 → 3. sc: B up 5, A down 3 → 2.
    expect(r.songs.map((x) => [x.up, x.down, x.score])).toEqual([
      [1, 1, 0],
      [5, 2, 3],
      [5, 3, 2],
    ]);
    expect(by(r.players, 'A').score).toBe(0);
  });

  it('sums a player’s songs, and gives people with more songs fewer votable songs (FR-8.2)', () => {
    // A has two songs: A may score 2 songs, B and C may score 3. Pool 10, cap 4:
    //   A: max(4, ceil(10 / 2)) = 5     B, C: max(4, ceil(10 / 3)) = 4
    const s = { ...base, perSongCap: 4 };
    const r = scoreRound(
      [song('a1', 'A'), song('a2', 'A'), song('sb', 'B'), song('sc', 'C')],
      [
        { userId: 'A', votes: { sb: e(5), sc: e(5) } },
        { userId: 'B', votes: { a1: e(4), a2: e(4), sc: e(2) } },
        { userId: 'C', votes: { a1: e(3), a2: e(3), sb: e(4) } },
      ],
      s,
      'x',
    );
    expect(r.songs.map((x) => [x.songId, x.score, x.maxScore])).toEqual([
      ['a1', 7, 8], // B and C: 4 + 4
      ['a2', 7, 8],
      ['sb', 9, 9], // A 5 + C 4
      ['sc', 7, 9], // A 5 + B 4
    ]);
    const a = by(r.players, 'A');
    expect([a.score, a.maxScore, a.fraction]).toEqual([14, 16, 0.875]);
    expect(a.voterIds).toEqual(['B', 'C']); // two songs, still two different voters
  });

  it('a song nobody could score has no percentage', () => {
    const r = scoreRound([song('sa', 'A')], [], base, 'x');
    expect(r.songs[0]).toMatchObject({ score: 0, maxScore: 0, fraction: 0 });
    expect(r.players[0]).toMatchObject({ absent: false, rank: 1 });
    expect(r.winnerUserId).toBeNull();
  });

  it('a round with no songs is empty', () => {
    expect(scoreRound([], [], base, 'x')).toEqual({
      songs: [],
      players: [],
      leaders: [],
      winnerUserId: null,
    });
  });
});

describe('scoreRound: absentees (FR-8.8)', () => {
  const songs = [song('sa', 'A'), song('sb', 'B'), song('sc', 'C')];

  it('keeps an absentee’s score but gives no rank and no win, and lists them last', () => {
    // C is the best song but cast no ballot.
    const r = scoreRound(
      songs,
      [
        { userId: 'A', votes: { sb: e(1), sc: e(5) } },
        { userId: 'B', votes: { sa: e(2), sc: e(5) } },
      ],
      base,
      'x',
    );
    expect(r.players.map((p) => [p.userId, p.score, p.rank, p.absent])).toEqual([
      ['A', 2, 1, false],
      ['B', 1, 2, false],
      ['C', 10, null, true],
    ]);
    expect(r.leaders).toEqual(['A']);
    expect(r.winnerUserId).toBe('A');
  });

  it('their points still count for the people who gave them', () => {
    const r = scoreRound(songs, [{ userId: 'A', votes: { sc: e(5) } }], base, 'x');
    expect(songBy(r.songs, 'sc')).toMatchObject({ score: 5 });
  });

  it('a ballot with no points and no comments does not count, but a comment alone does', () => {
    const empty = scoreRound(songs, [{ userId: 'A', votes: {} }], base, 'x');
    expect(by(empty.players, 'A').absent).toBe(true);
    const comment = scoreRound(songs, [{ userId: 'A', votes: { sb: e(0, 0, 'nice') } }], base, 'x');
    expect(by(comment.players, 'A').absent).toBe(false);
    expect(songBy(comment.songs, 'sb').awards).toEqual([
      { voterId: 'A', up: 0, down: 0, comment: 'nice' },
    ]);
  });

  it('someone with nothing to score is not absent', () => {
    const r = scoreRound([song('sa', 'A')], [], base, 'x');
    expect(by(r.players, 'A').absent).toBe(false);
  });

  it('a round where everyone is absent has no ranking and no winner', () => {
    const r = scoreRound(songs, [], base, 'x');
    expect(r.players.every((p) => p.absent && p.rank === null)).toBe(true);
    expect(r.winnerUserId).toBeNull();
  });
});

describe('scoreRound: ties (FR-8.5, FR-8.6)', () => {
  const s = { ...base, downvotesEnabled: true, downvotePool: 10 };
  type Votes = Record<string, Record<string, ReturnType<typeof e>>>;
  const run = (
    votes: Votes,
    songs = [song('sa', 'A'), song('sb', 'B'), song('sc', 'C'), song('sd', 'D')],
  ) =>
    scoreRound(
      songs,
      Object.entries(votes).map(([userId, v]) => ({ userId, votes: v })),
      s,
      'x',
    );
  const order = (r: ReturnType<typeof run>) => r.players.map((p) => [p.userId, p.rank]);

  it('prefers the song with votes from more different people', () => {
    // A and B both score 4. A's 4 came from one person, B's from two.
    const r = run({ C: { sa: e(4), sb: e(2) }, D: { sb: e(2) }, A: { sc: e(1) }, B: { sc: e(1) } });
    expect(r.players.slice(0, 2).map((p) => [p.userId, p.score, p.voterIds.length])).toEqual([
      ['B', 4, 2],
      ['A', 4, 1],
    ]);
    expect(order(r).slice(0, 2)).toEqual([
      ['B', 1],
      ['A', 2],
    ]);
  });

  it('then the song with the fewest down points', () => {
    // A: 3 + 2 up, 1 down = 4. B: 2 + 2 up = 4. Both have two voters; B has no down points.
    const r = run({
      C: { sa: e(3), sb: e(2) },
      D: { sa: e(2), sb: e(2) },
      B: { sa: e(0, 1) },
      A: { sc: e(1) },
    });
    expect(r.players.slice(0, 2).map((p) => [p.userId, p.score, p.downReceived])).toEqual([
      ['B', 4, 0],
      ['A', 4, 1],
    ]);
  });

  it('then down points from the fewest people', () => {
    // Five players. A and B each score 6 − 2 = 4 from the same two up voters and take 2 down
    // points; A's come from one person (E), B's from two (A and E).
    const songs = ['A', 'B', 'C', 'D', 'E'].map((u) => song(`s${u.toLowerCase()}`, u));
    const r = run(
      {
        C: { sa: e(3), sb: e(3) },
        D: { sa: e(3), sb: e(3) },
        E: { sa: e(0, 2), sb: e(0, 1) },
        A: { sb: e(0, 1) },
        B: { sc: e(1) },
      },
      songs,
    );
    expect(
      r.players.slice(0, 2).map((p) => [p.userId, p.score, p.downReceived, p.downVoterIds.length]),
    ).toEqual([
      ['A', 4, 2, 1],
      ['B', 4, 2, 2],
    ]);
  });

  it('then the song submitted first', () => {
    const songs = [
      song('sa', 'A', '2026-01-01T12:00:00.000Z'),
      song('sb', 'B', '2026-01-01T09:00:00.000Z'),
      song('sc', 'C'),
    ];
    const r = run(
      {
        A: { sb: e(3), sc: e(0, 0, 'x') },
        B: { sa: e(3), sc: e(0, 0, 'x') },
        C: { sa: e(3), sb: e(3) },
      },
      songs,
    );
    // A and B: 6 from two people, no down points. B was submitted earlier.
    expect(r.players.slice(0, 2).map((p) => [p.userId, p.rank])).toEqual([
      ['B', 1],
      ['A', 2],
    ]);
    expect(r.winnerUserId).toBe('B');
  });

  it('uses the earliest of a player’s songs when they have several', () => {
    const songs = [
      song('a1', 'A', '2026-01-01T12:00:00.000Z'),
      song('a2', 'A', '2026-01-01T08:00:00.000Z'),
      song('sb', 'B', '2026-01-01T09:00:00.000Z'),
    ];
    const r = run({ A: { sb: e(3) }, B: { a1: e(3) } }, songs);
    expect(by(r.players, 'A').firstSubmittedAt).toBe('2026-01-01T08:00:00.000Z');
  });

  it('does not count a voter who only gave down points or a comment as one who gave points', () => {
    const r = run({
      C: { sa: e(3), sb: e(3) },
      D: { sa: e(0, 2, 'meh'), sb: e(3) },
      A: { sc: e(1) },
      B: { sc: e(1) },
    });
    expect(by(r.players, 'A').voterIds).toEqual(['C']);
    expect(by(r.players, 'A').downVoterIds).toEqual(['D']);
  });

  it('ignores a vote on a song by its own submitter', () => {
    const r = run({ A: { sa: e(5), sb: e(1) }, B: { sc: e(1) } });
    expect(songBy(r.songs, 'sa')).toMatchObject({ up: 0, awards: [] });
  });

  it('shares a rank when everything is level, and the next rank skips (1, 1, 3)', () => {
    const r = run({
      C: { sa: e(3), sb: e(3) },
      D: { sa: e(3), sb: e(3), sc: e(1) },
      A: { sc: e(1) },
      B: { sc: e(1) },
    });
    expect(by(r.players, 'A')).toMatchObject({ score: 6, rank: 1 });
    expect(by(r.players, 'B')).toMatchObject({ score: 6, rank: 1 });
    expect(by(r.players, 'C').rank).toBe(3);
    expect(r.leaders).toEqual(['A', 'B']);
  });

  it('records one winner from a shared first place, the same every time', () => {
    const votes = {
      C: { sa: e(3), sb: e(3) },
      D: { sa: e(3), sb: e(3) },
      A: { sc: e(1) },
      B: { sc: e(1) },
    };
    const first = run(votes).winnerUserId;
    expect(['A', 'B']).toContain(first);
    for (let i = 0; i < 5; i++) expect(run(votes).winnerUserId).toBe(first);
  });

  it('has no winner when nobody scored', () => {
    const r = run({ A: {}, B: { sa: e(0, 1) } });
    expect(r.winnerUserId).toBeNull();
    expect(r.leaders).toEqual([]);
  });
});

describe('pickWinner', () => {
  it('is fixed by the seed and the people, not by their order', () => {
    const a = pickWinner(['u1', 'u2', 'u3'], 'league:1');
    expect(pickWinner(['u3', 'u2', 'u1'], 'league:1')).toBe(a);
    const seen = new Set(
      Array.from({ length: 40 }, (_, i) => pickWinner(['u1', 'u2', 'u3'], `league:${i}`)),
    );
    expect(seen.size).toBeGreaterThan(1); // not always the same person
  });

  it('returns nobody for nobody, and the one person for one', () => {
    expect(pickWinner([], 's')).toBeNull();
    expect(pickWinner(['only'], 's')).toBe('only');
  });
});

describe('buildStandings', () => {
  const o = (
    userId: string,
    score: number,
    maxScore: number,
    extra: Partial<RoundOutcome> = {},
  ): RoundOutcome => ({
    userId,
    score,
    maxScore,
    voterIds: [],
    downReceived: 0,
    downVoterIds: [],
    absent: false,
    ...extra,
  });

  it('adds scores and possible scores across rounds (FR-8.4)', () => {
    const s = buildStandings([
      [o('A', 7, 10), o('B', 6, 10)],
      [o('A', 3, 10), o('B', 8, 10)],
    ]);
    expect(s.map((x) => [x.userId, x.rank, x.score, x.maxScore, x.fraction, x.rounds])).toEqual([
      ['B', 1, 14, 20, 0.7, 2],
      ['A', 2, 10, 20, 0.5, 2],
    ]);
  });

  it('leaves an absent round out of both points and possible points (FR-8.8)', () => {
    const s = buildStandings([
      [o('A', 7, 10), o('B', 6, 10)],
      [o('A', 9, 10, { absent: true }), o('B', 2, 10)],
    ]);
    expect(by(s, 'A')).toMatchObject({ score: 7, maxScore: 10, rounds: 1, absences: 1 });
    expect(by(s, 'B')).toMatchObject({ score: 8, maxScore: 20, rounds: 2 });
    expect(by(s, 'A').fraction).toBe(0.7);
  });

  it('counts different people across the whole league, not round by round', () => {
    const s = buildStandings([
      [o('A', 5, 10, { voterIds: ['x', 'y'], downReceived: 1, downVoterIds: ['p'] })],
      [o('A', 5, 10, { voterIds: ['y', 'z'], downReceived: 2, downVoterIds: ['p', 'q'] })],
    ]);
    expect(s[0]).toMatchObject({ voterCount: 3, downReceived: 3, downVoterCount: 2 });
  });

  it('breaks ties by voters, then fewest down points, then fewest people downvoting', () => {
    const s = buildStandings([
      [
        o('A', 5, 10, { voterIds: ['x'] }),
        o('B', 5, 10, { voterIds: ['x', 'y'], downReceived: 2, downVoterIds: ['p'] }),
        o('C', 5, 10, { voterIds: ['x', 'y'], downReceived: 1, downVoterIds: ['p', 'q'] }),
        o('D', 5, 10, { voterIds: ['x', 'y'], downReceived: 1, downVoterIds: ['p'] }),
        o('E', 1, 10),
      ],
    ]);
    expect(s.map((x) => [x.userId, x.rank])).toEqual([
      ['D', 1],
      ['C', 2],
      ['B', 3],
      ['A', 4],
      ['E', 5],
    ]);
  });

  it('shares a rank when level on everything, and skips the next', () => {
    const s = buildStandings([[o('A', 5, 10), o('B', 5, 10), o('C', 1, 10)]]);
    expect(s.map((x) => [x.userId, x.rank])).toEqual([
      ['A', 1],
      ['B', 1],
      ['C', 3],
    ]);
  });

  it('is empty before any round has been revealed', () => {
    expect(buildStandings([])).toEqual([]);
  });

  it('lists someone absent from every round after everyone else, even one with no points', () => {
    const s = buildStandings([[o('A', 0, 10), o('B', 9, 10, { absent: true })]]);
    expect(s.map((x) => [x.userId, x.rank])).toEqual([
      ['A', 1],
      ['B', 2],
    ]);
  });

  it('lists someone who was absent from every round, with nothing', () => {
    const s = buildStandings([[o('A', 4, 10), o('B', 9, 10, { absent: true })]]);
    expect(by(s, 'B')).toMatchObject({ score: 0, rounds: 0, absences: 1, rank: 2 });
  });
});

describe('leagueChampions', () => {
  const o = (userId: string, score: number): RoundOutcome => ({
    userId,
    score,
    maxScore: 10,
    voterIds: [],
    downReceived: 0,
    downVoterIds: [],
    absent: false,
  });

  it('names the leader, or everyone sharing the lead', () => {
    expect(leagueChampions(buildStandings([[o('A', 5), o('B', 3)]]))).toEqual(['A']);
    expect(leagueChampions(buildStandings([[o('A', 5), o('B', 5)]]))).toEqual(['A', 'B']);
  });

  it('names nobody when nobody scored', () => {
    expect(leagueChampions(buildStandings([[o('A', 0), o('B', 0)]]))).toEqual([]);
    expect(leagueChampions([])).toEqual([]);
  });
});
