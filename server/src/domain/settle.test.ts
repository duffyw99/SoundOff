import { phaseAt } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import { getBallot, saveBallot, submitBallot } from './ballots';
import type { BallotDoc, RoundDoc } from './docs';
import { paths } from './paths';
import { removeMember } from './members';
import { absentees, closeVotingIfEveryoneVoted, settleRound } from './settle';
import { getPlaylist, submitSong } from './submissions';
import { clockTo, launchedLeague, link, type SubmissionWorld } from './submissionsKit';
import { approvedMember } from './testkit';

/** Owner, Sam and Pat each submit one song; Kim submits nothing. Voting is open. */
async function votingWorld(settings: Record<string, unknown> = {}, extraSubmitters = true) {
  const w = await launchedLeague(settings);
  const kim = await approvedMember(
    w.h,
    w.league,
    w.league.inviteToken as string,
    w.owner.id,
    'Kim',
  );
  const picks: [string, string][] = extraSubmitters
    ? [
        [w.owner.id, 'aaaaaaaaaa1'],
        [w.sam.userId, 'bbbbbbbbbb2'],
        [w.pat.userId, 'cccccccccc3'],
      ]
    : [[w.owner.id, 'aaaaaaaaaa1']];
  for (const [id, video] of picks) {
    await submitSong(w.h.ctx, id, w.league.id, '1', { link: link(video) });
  }
  clockTo(w, 4);
  return { w, kim: kim.userId };
}

const others = async (w: SubmissionWorld, userId: string) =>
  (await getPlaylist(w.h.ctx, userId, w.league.id, '1')).tracks
    .filter((t) => !t.mine)
    .map((t) => t.id) as [string, string];
const save = (w: SubmissionWorld, userId: string, votes: unknown) =>
  saveBallot(w.h.ctx, userId, w.league.id, '1', { votes } as Record<string, unknown>);
const submit = async (w: SubmissionWorld, userId: string) => {
  const [a, b] = await others(w, userId);
  return submitBallot(w.h.ctx, userId, w.league.id, '1', {
    votes: { [a]: { up: 5 }, [b]: { up: 5 } },
  });
};
const round = async (w: SubmissionWorld, index = 1) =>
  (await w.h.ctx.db.get<RoundDoc>(paths.round(w.league.id, index))) as RoundDoc;
const stored = (w: SubmissionWorld, userId: string) =>
  w.h.ctx.db.get<BallotDoc>(paths.ballot(w.league.id, 1, userId));

describe('settling a round: drafts become final', () => {
  it('does nothing while voting is open', async () => {
    const { w } = await votingWorld();
    const [a] = await others(w, w.sam.userId);
    await save(w, w.sam.userId, { [a]: { up: 3 } });
    expect(await settleRound(w.h.ctx, w.league.id, 1)).toBe(0);
    expect((await stored(w, w.sam.userId))?.status).toBe('draft');
  });

  it('finalizes drafts as they stand once voting has closed, stamped with the closing time', async () => {
    const { w } = await votingWorld();
    const [a] = await others(w, w.sam.userId);
    await save(w, w.sam.userId, { [a]: { up: 3, comment: 'half done' } });
    clockTo(w, 8);
    expect(await settleRound(w.h.ctx, w.league.id, 1)).toBe(1);
    expect(await stored(w, w.sam.userId)).toMatchObject({
      status: 'final',
      votes: { [a]: { up: 3, down: 0, comment: 'half done' } },
      finalizedAt: (await round(w)).votingClosesAt,
    });
  });

  it('leaves a final ballot exactly as it was, and does nothing the second time', async () => {
    const { w } = await votingWorld();
    await submit(w, w.sam.userId);
    const before = await stored(w, w.sam.userId);
    const [a] = await others(w, w.pat.userId);
    await save(w, w.pat.userId, { [a]: { up: 1 } });
    clockTo(w, 8);
    expect(await settleRound(w.h.ctx, w.league.id, 1)).toBe(1);
    expect(await settleRound(w.h.ctx, w.league.id, 1)).toBe(0);
    expect(await stored(w, w.sam.userId)).toEqual(before);
  });

  it('is safe with no ballots at all', async () => {
    const { w } = await votingWorld();
    clockTo(w, 8);
    expect(await settleRound(w.h.ctx, w.league.id, 1)).toBe(0);
  });

  it('is done by the first read of a ballot after voting closes', async () => {
    const { w } = await votingWorld();
    const [a] = await others(w, w.sam.userId);
    await save(w, w.sam.userId, { [a]: { up: 3 } });
    clockTo(w, 8);
    const r = await getBallot(w.h.ctx, w.sam.userId, w.league.id, '1');
    expect(r.ballot?.status).toBe('final');
    expect((await stored(w, w.sam.userId))?.status).toBe('final');
  });

  it('cannot be raced by a late save: nothing is saved once voting has closed', async () => {
    const { w } = await votingWorld();
    clockTo(w, 8);
    await expect(save(w, w.sam.userId, {})).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('absentees', () => {
  it('are submitters with no ballot at all; partial and finalized-draft ballots count', async () => {
    const { w, kim } = await votingWorld();
    await submit(w, w.sam.userId); // full
    await save(w, w.pat.userId, { [(await others(w, w.pat.userId))[0]]: { up: 2 } }); // partial draft
    await save(w, w.owner.id, {}); // an empty draft
    clockTo(w, 8);
    expect(await absentees(w.h.ctx, w.league.id, 1)).toEqual([w.owner.id]);
    // Kim submitted nothing, so there was nothing to be absent from.
    expect(await absentees(w.h.ctx, w.league.id, 1)).not.toContain(kim);
  });

  it('count a comment alone as a ballot', async () => {
    const { w } = await votingWorld();
    const [a] = await others(w, w.owner.id);
    await save(w, w.owner.id, { [a]: { comment: 'only words' } });
    await submit(w, w.sam.userId);
    await submit(w, w.pat.userId);
    clockTo(w, 8);
    expect(await absentees(w.h.ctx, w.league.id, 1)).toEqual([]);
  });

  it('are nobody before voting closes', async () => {
    const { w } = await votingWorld();
    expect(await absentees(w.h.ctx, w.league.id, 1)).toEqual([]);
  });

  it('never include someone with nothing to score', async () => {
    const { w } = await votingWorld({}, false); // only the owner submitted
    clockTo(w, 8);
    expect(await absentees(w.h.ctx, w.league.id, 1)).toEqual([]);
  });
});

describe('Dynamic pacing ends voting when everyone has voted', () => {
  it('closes at the last ballot, moves later rounds earlier, and finalizes', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    const round2Before = (await round(w, 2)).submissionOpensAt;
    const a = await submit(w, w.owner.id);
    const b = await submit(w, w.sam.userId);
    expect(a.votingClosed).toBeUndefined();
    expect(b.votingClosed).toBeUndefined();
    expect(phaseAt(await round(w), w.h.ctx.now())).toBe('voting');

    const last = await submit(w, w.pat.userId);
    expect(last.votingClosed).toBe(true);
    const closed = await round(w);
    expect(phaseAt(closed, w.h.ctx.now())).toBe('revealed');
    expect(closed.votingClosesAt).toBe(w.h.ctx.now().toISOString());
    expect(Date.parse((await round(w, 2)).submissionOpensAt)).toBeLessThan(
      Date.parse(round2Before),
    );
    expect((await stored(w, w.pat.userId))?.status).toBe('final');
  });

  it('does not close while a submitter has not voted', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    // The owner never votes, so voting is not complete and nothing closes.
    await submit(w, w.sam.userId);
    const last = await submit(w, w.pat.userId);
    expect(last.votingClosed).toBeUndefined();
    expect(phaseAt(await round(w), w.h.ctx.now())).toBe('voting');
  });

  it('does not wait for a member who submitted nothing', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    await submit(w, w.owner.id);
    await submit(w, w.sam.userId);
    expect((await submit(w, w.pat.userId)).votingClosed).toBe(true);
  });

  it('does not wait for someone who left the league', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    await submit(w, w.owner.id);
    await submit(w, w.sam.userId);
    await removeMember(w.h.ctx, {
      actorId: w.owner.id,
      leagueId: w.league.id,
      userId: w.pat.userId,
      block: false,
    });
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 1)).toBe(true);
  });

  it('does not close a round where nobody has anything to vote on', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' }, false); // only the owner submitted
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 1)).toBe(false);
    expect(phaseAt(await round(w), w.h.ctx.now())).toBe('voting');
  });

  it('never closes early in Steady pacing', async () => {
    const { w } = await votingWorld({ pacing: 'steady' });
    await submit(w, w.owner.id);
    await submit(w, w.sam.userId);
    const last = await submit(w, w.pat.userId);
    expect(last.votingClosed).toBeUndefined();
    expect(phaseAt(await round(w), w.h.ctx.now())).toBe('voting');
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 1)).toBe(false);
  });

  it('does not close a round that has not reached voting, or one already closed', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    await submit(w, w.owner.id);
    await submit(w, w.sam.userId);
    await submit(w, w.pat.userId); // this one closes it
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 1)).toBe(false);
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 2)).toBe(false);
  });

  it('a draft left unsent by someone does not count as having voted', async () => {
    const { w } = await votingWorld({ pacing: 'dynamic' });
    await submit(w, w.owner.id);
    await submit(w, w.sam.userId);
    const [a, b] = await others(w, w.pat.userId);
    await save(w, w.pat.userId, { [a]: { up: 5 }, [b]: { up: 5 } });
    expect(await closeVotingIfEveryoneVoted(w.h.ctx, w.league.id, 1)).toBe(false);
  });
});
