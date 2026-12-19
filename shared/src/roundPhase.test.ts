import { describe, expect, it } from 'vitest';
import { DAY_MS, MAX_EXTENSION_MS, applyRoundAction, generateSchedule, phaseAt } from './index';
import type { RoundAction, RoundState } from './index';

const START = new Date('2026-12-21T14:00:00Z');
const iso = (offsetMs: number, from = START) => new Date(from.getTime() + offsetMs).toISOString();

function league(count = 4): RoundState[] {
  const r = generateSchedule(START, { rounds: count, submissionDays: 3, votingDays: 4 }, START);
  if (!r.ok) throw new Error('bad schedule');
  return r.rounds.map((x) => ({
    submissionOpensAt: x.submissionOpensAt,
    submissionClosesAt: x.submissionClosesAt,
    votingClosesAt: x.votingClosesAt,
    version: 1,
  }));
}
const at = (offsetDays: number) => new Date(START.getTime() + offsetDays * DAY_MS);

function apply(
  rounds: RoundState[],
  index: number,
  action: RoundAction,
  now: Date,
  pacing: 'steady' | 'dynamic' = 'steady',
) {
  const result = applyRoundAction(rounds, index, action, now, pacing);
  if (!result.ok) throw new Error(`${result.reason}: ${result.message}`);
  return result;
}

describe('phaseAt', () => {
  const [round1] = league();
  it('follows the clock, and a boundary instant belongs to the next phase', () => {
    expect(phaseAt(round1 as RoundState, new Date(START.getTime() - 1))).toBe('scheduled');
    expect(phaseAt(round1 as RoundState, START)).toBe('submission');
    expect(phaseAt(round1 as RoundState, at(3))).toBe('voting');
    expect(phaseAt(round1 as RoundState, new Date(at(3).getTime() - 1))).toBe('submission');
    expect(phaseAt(round1 as RoundState, at(7))).toBe('revealed');
    expect(phaseAt(round1 as RoundState, at(100))).toBe('revealed');
  });

  it('is repeatable: the same clock always gives the same phase', () => {
    for (let i = 0; i < 5; i++) expect(phaseAt(round1 as RoundState, at(4))).toBe('voting');
  });
});

describe('advance', () => {
  it('ends the submission phase now and leaves later rounds alone', () => {
    const rounds = league();
    const now = at(1);
    const result = apply(rounds, 1, { type: 'advance', from: 'submission' }, now);
    expect(result.changed).toBe(true);
    expect(result.changedRounds).toEqual([1]);
    expect(phaseAt(result.rounds[0] as RoundState, now)).toBe('voting');
    expect(result.rounds[0]?.votingClosesAt).toBe(rounds[0]?.votingClosesAt); // voting still ends on time
    expect(result.rounds[1]).toEqual(rounds[1]); // steady pacing: round 2 keeps its time
    expect(result.rounds[0]?.version).toBe(2);
  });

  it('ends the voting phase now', () => {
    const rounds = league();
    const now = at(5);
    const result = apply(rounds, 1, { type: 'advance', from: 'voting' }, now);
    expect(phaseAt(result.rounds[0] as RoundState, now)).toBe('revealed');
    expect(result.rounds[1]).toEqual(rounds[1]);
  });

  it('does nothing the second time', () => {
    const now = at(1);
    const first = apply(league(), 1, { type: 'advance', from: 'submission' }, now);
    const second = apply(first.rounds, 1, { type: 'advance', from: 'submission' }, now);
    expect(second.changed).toBe(false);
    expect(second.changedRounds).toEqual([]);
    expect(second.rounds).toEqual(first.rounds);
  });

  it('does nothing if the clock already moved past the phase the admin saw', () => {
    const result = apply(league(), 1, { type: 'advance', from: 'submission' }, at(5));
    expect(result.changed).toBe(false);
  });

  it('refuses a phase that is not running yet, or a round that does not exist', () => {
    expect(
      applyRoundAction(league(), 2, { type: 'advance', from: 'submission' }, at(1)),
    ).toMatchObject({
      ok: false,
      reason: 'wrong-phase',
    });
    expect(applyRoundAction(league(), 1, { type: 'advance', from: 'voting' }, at(1))).toMatchObject(
      {
        ok: false,
        reason: 'wrong-phase',
      },
    );
    expect(applyRoundAction(league(), 9, { type: 'advance', from: 'voting' }, at(1))).toMatchObject(
      {
        ok: false,
        reason: 'no-such-round',
      },
    );
  });

  it('does not change its input', () => {
    const rounds = league();
    const copy = structuredClone(rounds);
    apply(rounds, 1, { type: 'advance', from: 'submission' }, at(1));
    expect(rounds).toEqual(copy);
  });
});

describe('advance with dynamic pacing', () => {
  it('ending submission early moves voting and every later round earlier by the time saved', () => {
    const rounds = league();
    const now = at(1); // submission was due on day 3, so 2 days are saved
    const result = apply(rounds, 1, { type: 'advance', from: 'submission' }, now, 'dynamic');
    expect(result.changedRounds).toEqual([1, 2, 3, 4]);
    expect(result.rounds[0]?.submissionClosesAt).toBe(now.toISOString());
    expect(result.rounds[0]?.votingClosesAt).toBe(iso(5 * DAY_MS)); // voting keeps its full 4 days
    expect(phaseAt(result.rounds[0] as RoundState, now)).toBe('voting');
    expect(result.rounds[1]?.submissionOpensAt).toBe(iso(5 * DAY_MS));
    expect(result.rounds[1]?.votingClosesAt).toBe(iso(12 * DAY_MS)); // was day 14
    expect(result.rounds.every((r, i) => r.version === (rounds[i]?.version ?? 0) + 1)).toBe(true);
  });

  it('ending voting early opens the next round straight away and keeps all lengths', () => {
    const rounds = league();
    const now = at(5); // voting was due on day 7
    const result = apply(rounds, 1, { type: 'advance', from: 'voting' }, now, 'dynamic');
    expect(result.rounds[0]?.votingClosesAt).toBe(now.toISOString());
    expect(result.rounds[1]?.submissionOpensAt).toBe(now.toISOString());
    expect(phaseAt(result.rounds[0] as RoundState, now)).toBe('revealed');
    expect(phaseAt(result.rounds[1] as RoundState, now)).toBe('submission');
    for (const r of result.rounds.slice(1)) {
      expect(Date.parse(r.submissionClosesAt) - Date.parse(r.submissionOpensAt)).toBe(3 * DAY_MS);
      expect(Date.parse(r.votingClosesAt) - Date.parse(r.submissionClosesAt)).toBe(4 * DAY_MS);
    }
  });

  it('only the last round is untouched by later shifts, and a one-round league just ends', () => {
    const one = league(1);
    const result = apply(one, 1, { type: 'advance', from: 'submission' }, at(1), 'dynamic');
    expect(result.changedRounds).toEqual([1]);
    expect(result.rounds[0]?.votingClosesAt).toBe(iso(5 * DAY_MS));
  });

  it('does nothing the second time', () => {
    const now = at(1);
    const first = apply(league(), 1, { type: 'advance', from: 'submission' }, now, 'dynamic');
    const second = apply(first.rounds, 1, { type: 'advance', from: 'submission' }, now, 'dynamic');
    expect(second.changed).toBe(false);
    expect(second.rounds).toEqual(first.rounds);
  });

  it('steady is the default and leaves later rounds where they were', () => {
    const rounds = league();
    const result = apply(rounds, 1, { type: 'advance', from: 'voting' }, at(5));
    expect(result.rounds[1]).toEqual(rounds[1]);
  });
});

describe('extend', () => {
  it('moves the deadline and shifts everything after it by the same amount', () => {
    const rounds = league();
    const to = iso(3 * DAY_MS + 2 * DAY_MS); // submission deadline +2 days
    const result = apply(rounds, 1, { type: 'extend', phase: 'submission', to }, at(1));
    expect(result.changed).toBe(true);
    expect(result.changedRounds).toEqual([1, 2, 3, 4]);
    expect(result.rounds[0]?.submissionClosesAt).toBe(to);
    expect(result.rounds[0]?.votingClosesAt).toBe(iso(9 * DAY_MS)); // voting keeps its 4 days
    expect(result.rounds[1]?.submissionOpensAt).toBe(result.rounds[0]?.votingClosesAt);
    expect(result.rounds.every((r, i) => r.version === (rounds[i]?.version ?? 0) + 1)).toBe(true);
  });

  it('extending voting leaves the submission deadline alone', () => {
    const rounds = league();
    const to = iso(7 * DAY_MS + DAY_MS);
    const result = apply(rounds, 1, { type: 'extend', phase: 'voting', to }, at(5));
    expect(result.rounds[0]?.submissionClosesAt).toBe(rounds[0]?.submissionClosesAt);
    expect(result.rounds[0]?.votingClosesAt).toBe(to);
    expect(result.rounds[1]?.submissionOpensAt).toBe(to);
  });

  it('does nothing the second time, so a double click extends once', () => {
    const to = iso(5 * DAY_MS);
    const first = apply(league(), 1, { type: 'extend', phase: 'submission', to }, at(1));
    const second = apply(first.rounds, 1, { type: 'extend', phase: 'submission', to }, at(1));
    expect(second.changed).toBe(false);
    expect(second.rounds).toEqual(first.rounds);
  });

  it('refuses an earlier deadline, a too-long extension, and a bad instant', () => {
    const base = league();
    const run = (to: string) =>
      applyRoundAction(base, 1, { type: 'extend', phase: 'submission', to }, at(1));
    expect(run(iso(2 * DAY_MS))).toMatchObject({ ok: false, reason: 'not-later' });
    expect(run(iso(3 * DAY_MS + MAX_EXTENSION_MS + 1))).toMatchObject({
      ok: false,
      reason: 'too-long',
    });
    expect(run(iso(3 * DAY_MS + MAX_EXTENSION_MS)).ok).toBe(true);
    expect(run('not a date')).toMatchObject({ ok: false, reason: 'invalid-instant' });
  });

  it('refuses a phase that is not the one running, or one that has ended', () => {
    const rounds = league();
    expect(
      applyRoundAction(rounds, 1, { type: 'extend', phase: 'voting', to: iso(9 * DAY_MS) }, at(1)),
    ).toMatchObject({ ok: false, reason: 'wrong-phase' });
    expect(
      applyRoundAction(
        rounds,
        1,
        { type: 'extend', phase: 'submission', to: iso(5 * DAY_MS) },
        at(4),
      ),
    ).toMatchObject({ ok: false, reason: 'wrong-phase' });
    expect(
      applyRoundAction(
        rounds,
        2,
        { type: 'extend', phase: 'submission', to: iso(12 * DAY_MS) },
        at(1),
      ),
    ).toMatchObject({ ok: false, reason: 'wrong-phase' });
  });

  it('can push past the next round: that round moves too and nothing overlaps', () => {
    const rounds = league(3);
    const result = apply(
      rounds,
      1,
      { type: 'extend', phase: 'voting', to: iso(7 * DAY_MS + 10 * DAY_MS) },
      at(5),
    );
    for (let i = 1; i < result.rounds.length; i++) {
      expect(result.rounds[i]?.submissionOpensAt).toBe(result.rounds[i - 1]?.votingClosesAt);
    }
    expect(Date.parse(result.rounds[1]?.submissionOpensAt ?? '')).toBe(
      START.getTime() + 17 * DAY_MS,
    );
  });
});

describe('random sequences of actions', () => {
  it('never produce overlapping or reversed rounds, and repeating the last action changes nothing', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let run = 0; run < 200; run++) {
      const pacing = run % 2 === 0 ? 'steady' : 'dynamic';
      let rounds = league(5);
      let clock = START.getTime();
      for (let step = 0; step < 25; step++) {
        clock += Math.floor(random() * 3 * DAY_MS);
        const now = new Date(clock);
        const index = 1 + Math.floor(random() * 5);
        const round = rounds[index - 1] as RoundState;
        const phase = phaseAt(round, now);
        let action: RoundAction;
        if (random() < 0.5) {
          action = { type: 'advance', from: random() < 0.5 ? 'submission' : 'voting' };
        } else {
          const phaseName = random() < 0.5 ? 'submission' : 'voting';
          const current = Date.parse(
            phaseName === 'submission' ? round.submissionClosesAt : round.votingClosesAt,
          );
          action = {
            type: 'extend',
            phase: phaseName,
            to: new Date(current + Math.floor(random() * 3 * DAY_MS)).toISOString(),
          };
        }
        const result = applyRoundAction(rounds, index, action, now, pacing);
        void phase;
        if (!result.ok) continue;
        rounds = result.rounds;
        const again = applyRoundAction(rounds, index, action, now, pacing);
        if (again.ok) expect(again.changed).toBe(false);

        for (let i = 0; i < rounds.length; i++) {
          const r = rounds[i] as RoundState;
          expect(Date.parse(r.submissionOpensAt)).toBeLessThanOrEqual(
            Date.parse(r.submissionClosesAt),
          );
          expect(Date.parse(r.submissionClosesAt)).toBeLessThanOrEqual(
            Date.parse(r.votingClosesAt),
          );
          if (i > 0) {
            expect(Date.parse(r.submissionOpensAt)).toBeGreaterThanOrEqual(
              Date.parse((rounds[i - 1] as RoundState).votingClosesAt),
            );
          }
        }
      }
    }
  });
});
