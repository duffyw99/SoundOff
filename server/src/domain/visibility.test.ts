import type { RoundPhase } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import type { EntryDoc, SubmissionDoc } from './docs';
import { visibleSongs } from './visibility';

const song = (id: string, userId: string, comment: string | null = null): SubmissionDoc => ({
  id,
  userId,
  provider: 'youtube',
  trackId: `track-${id}`,
  url: `https://www.youtube.com/watch?v=track-${id}`,
  title: `Title ${id}`,
  artist: `Artist ${id}`,
  channelTitle: `Channel ${id}`,
  durationSeconds: 200,
  thumbnailUrl: 'https://i.ytimg.com/vi/x/mqdefault.jpg',
  comment,
  createdAt: '2026-12-11T13:00:00.000Z',
  updatedAt: '2026-12-11T13:00:00.000Z',
});

const entries: EntryDoc[] = [
  { submissions: [song('s_b', 'u_ann', 'ann says hi'), song('s_d', 'u_ann')] },
  { submissions: [song('s_a', 'u_bob', 'bob says hi')] },
];
const names = new Map([
  ['u_ann', 'Ann'],
  ['u_bob', 'Bob'],
]);

const shown = (
  phase: RoundPhase,
  requesterId: string,
  commentVisibility: 'anonymous' | 'hidden' = 'anonymous',
  from: readonly EntryDoc[] = entries,
) => visibleSongs({ phase, requesterId, commentVisibility, entries: from, names });

/** What a person is shown, sorted by ID so the tests about content do not depend on the shuffle. */
const view = (
  phase: RoundPhase,
  requesterId: string,
  commentVisibility: 'anonymous' | 'hidden' = 'anonymous',
) => [...shown(phase, requesterId, commentVisibility)].sort((a, b) => a.id.localeCompare(b.id));

describe('before voting', () => {
  it.each<RoundPhase>(['scheduled', 'submission'])(
    '%s: only the requester’s own songs',
    (phase) => {
      expect(view(phase, 'u_ann').map((s) => s.id)).toEqual(['s_b', 's_d']);
      expect(view(phase, 'u_bob').map((s) => s.id)).toEqual(['s_a']);
      expect(view(phase, 'u_nobody')).toEqual([]);
      for (const who of ['u_ann', 'u_bob', 'u_nobody']) {
        expect(JSON.stringify(view(phase, who))).not.toContain('submitter');
      }
    },
  );

  it('own songs keep their comment', () => {
    expect(view('submission', 'u_ann')[0]?.comment).toBe('ann says hi');
  });
});

describe('voting', () => {
  it('shows every song, with no submitter anywhere in the output', () => {
    for (const who of ['u_ann', 'u_bob', 'u_nobody']) {
      const out = view('voting', who);
      expect(out.map((s) => s.id)).toEqual(['s_a', 's_b', 's_d']);
      const text = JSON.stringify(out);
      for (const secret of ['submitter', 'u_ann', 'u_bob', 'Ann', 'Bob', 'userId']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('marks only the requester’s own songs', () => {
    expect(view('voting', 'u_ann').map((s) => [s.id, s.mine])).toEqual([
      ['s_a', false],
      ['s_b', true],
      ['s_d', true],
    ]);
    expect(view('voting', 'u_nobody').every((s) => !s.mine)).toBe(true);
  });

  it('shows comments anonymously when the league allows it', () => {
    expect(view('voting', 'u_nobody').map((s) => s.comment)).toEqual([
      'bob says hi',
      'ann says hi',
      null,
    ]);
  });

  it('hides other players’ comments, but not the requester’s own, when the league hides them', () => {
    expect(view('voting', 'u_nobody', 'hidden').map((s) => s.comment)).toEqual([null, null, null]);
    expect(view('voting', 'u_ann', 'hidden').map((s) => [s.id, s.comment])).toEqual([
      ['s_a', null],
      ['s_b', 'ann says hi'],
      ['s_d', null],
    ]);
  });

  describe('the order', () => {
    // Twelve songs from four people, in the order they were stored: by person, then by time.
    const many: EntryDoc[] = ['u_a', 'u_b', 'u_c', 'u_d'].map((u, i) => ({
      submissions: [1, 2, 3].map((n) => ({
        ...song(`s_${u}_${n}`, u),
        createdAt: `2026-12-11T13:0${i}:0${n}.000Z`,
      })),
    }));
    const ids = (who: string, from = many) =>
      shown('voting', who, 'anonymous', from).map((x) => x.id);
    const stored = many.flatMap((e) => e.submissions.map((x) => x.id));

    it('is not the order the songs were stored or submitted in', () => {
      for (const who of ['u_a', 'u_b', 'u_x']) expect(ids(who)).not.toEqual(stored);
    });

    it('does not group a person’s songs together or follow the submitters', () => {
      const order = ids('u_x').map((id) => id.split('_')[2]);
      expect(order).not.toEqual([...order].sort());
    });

    it('is the same every time the same person asks, whatever order the data comes in', () => {
      const reversed = [...many]
        .reverse()
        .map((e) => ({ submissions: [...e.submissions].reverse() }));
      expect(ids('u_x', reversed)).toEqual(ids('u_x'));
      expect(ids('u_x')).toEqual(ids('u_x'));
    });

    it('is different for different people', () => {
      expect(ids('u_a')).not.toEqual(ids('u_b'));
    });

    it('still shows every song exactly once', () => {
      expect([...ids('u_x')].sort()).toEqual([...stored].sort());
    });

    it('is shuffled after the reveal too, with nothing else changed', () => {
      const out = shown('revealed', 'u_x', 'anonymous', many);
      expect(out.map((x) => x.id)).not.toEqual(stored);
      expect(out.every((x) => x.submitter !== undefined)).toBe(true);
    });
  });
});

describe('revealed', () => {
  it('shows everything, with submitters and names', () => {
    const out = view('revealed', 'u_nobody', 'hidden');
    expect(out.map((s) => [s.id, s.submitter, s.comment])).toEqual([
      ['s_a', { id: 'u_bob', displayName: 'Bob' }, 'bob says hi'],
      ['s_b', { id: 'u_ann', displayName: 'Ann' }, 'ann says hi'],
      ['s_d', { id: 'u_ann', displayName: 'Ann' }, null],
    ]);
  });

  it('names someone who has left as a former member', () => {
    const out = visibleSongs({
      phase: 'revealed',
      requesterId: 'u_x',
      commentVisibility: 'anonymous',
      entries,
      names: new Map(),
    });
    expect(out[0]?.submitter?.displayName).toBe('Former member');
  });
});

describe('what is sent', () => {
  it('lists exactly the intended fields and nothing stored beyond them', () => {
    const own = view('submission', 'u_ann')[0] as object;
    expect(Object.keys(own).sort()).toEqual(
      [
        'artist',
        'channelTitle',
        'comment',
        'durationSeconds',
        'id',
        'mine',
        'thumbnailUrl',
        'title',
        'trackId',
        'url',
      ].sort(),
    );
  });
});
