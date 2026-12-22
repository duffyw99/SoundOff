import { useCallback, useEffect, useRef, useState } from 'react';
import {
  COMMENT_MAX_LENGTH,
  ballotProgress,
  checkBallot,
  type BallotResponse,
  type BallotVotes,
  type PlaylistTrack,
  type RoundSongsResponse,
} from '@soundoff/shared';
import { api } from '../../api';
import { Button, Loading, Notice } from '../../components/ui';
import { useAsync } from '../../hooks';
import { useLeague } from './context';
import { Deck } from './Listening';

/** What a voter has put on one song: net points (up is positive, down negative) and a comment. */
interface Entry {
  net: number;
  comment: string;
}
type Entries = Record<string, Entry>;

const fromVotes = (votes: BallotVotes): Entries =>
  Object.fromEntries(
    Object.entries(votes).map(([id, v]) => [id, { net: v.up - v.down, comment: v.comment ?? '' }]),
  );

/** The ballot as the server takes it. Songs with nothing on them are left out. */
function toVotes(entries: Entries): BallotVotes {
  const votes: BallotVotes = {};
  for (const [id, e] of Object.entries(entries)) {
    if (e.net === 0 && e.comment.trim() === '') continue;
    votes[id] = {
      up: Math.max(e.net, 0),
      down: Math.max(-e.net, 0),
      comment: e.comment.trim() === '' ? null : e.comment,
    };
  }
  return votes;
}

const spentOf = (entries: Entries) => {
  let up = 0;
  let down = 0;
  for (const e of Object.values(entries)) {
    if (e.net > 0) up += e.net;
    else down -= e.net;
  }
  return { up, down };
};

const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/**
 * Voting: the playlist with a ballot on top of it. Each song you did not submit gets points (+ for
 * up, − for down, never both), and an optional comment. Every point must be spent before the
 * ballot can be submitted, and submitting locks it. The rules are the shared ones the server uses,
 * so the screen never allows what the server would refuse.
 */
export function Voting({
  leagueId,
  roundIndex,
  onClosed,
}: {
  leagueId: string;
  roundIndex: number;
  /** Called when submitting this ballot ended voting for everyone (Dynamic pacing). */
  onClosed: () => void;
}) {
  const key = `${leagueId}:${roundIndex}`;
  const playlist = useAsync(() => api.playlist(leagueId, roundIndex), `${key}:playlist`);
  const ballot = useAsync(() => api.ballot(leagueId, roundIndex), `${key}:ballot`);
  // Other people's comments, where the league shows them. Not needed to vote, so a failure is ignored.
  const songs = useAsync(() => api.roundSongs(leagueId, roundIndex), `${key}:songs`);

  const first = (playlist.loading && !playlist.data) || (ballot.loading && !ballot.data);
  if (first) return <Loading label="Loading the playlist…" />;
  if (!playlist.data || !ballot.data) {
    return (
      <div className="stack">
        <Notice kind="error">
          {(playlist.error ?? ballot.error)?.message ?? 'Could not load voting.'}
        </Notice>
        <Button
          onClick={() => {
            void playlist.reload();
            void ballot.reload();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (playlist.data.tracks.length === 0)
    return <p>There are no songs to listen to in this round.</p>;
  return (
    <VotingDeck
      leagueId={leagueId}
      roundIndex={roundIndex}
      tracks={playlist.data.tracks}
      state={ballot.data}
      comments={songs.data}
      onClosed={onClosed}
    />
  );
}

function VotingDeck({
  leagueId,
  roundIndex,
  tracks,
  state,
  comments,
  onClosed,
}: {
  leagueId: string;
  roundIndex: number;
  tracks: PlaylistTrack[];
  state: BallotResponse;
  comments: RoundSongsResponse | undefined;
  onClosed: () => void;
}) {
  const { league } = useLeague();
  const settings = league.settings;
  const limits = state.limits;

  const [entries, setEntries] = useState<Entries>(() => fromVotes(state.ballot?.votes ?? {}));
  const [locked, setLocked] = useState(state.ballot?.status === 'final');
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [closed, setClosed] = useState(false);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const version = useRef(0);
  const confirmBox = useRef<HTMLDivElement>(null);
  const doneBox = useRef<HTMLDivElement>(null);

  const canEdit = state.canVote && !locked && limits !== null;
  const votes = toVotes(entries);
  const spent = spentOf(entries);
  const check = checkBallot(
    votes,
    tracks.map((t) => ({ id: t.id, mine: t.mine })),
    settings,
    'final',
  );

  const change = (id: string, update: (e: Entry) => Entry) => {
    setEntries((all) => ({ ...all, [id]: update(all[id] ?? { net: 0, comment: '' }) }));
    version.current += 1;
    setDirty(true);
    setSaveState('idle');
    setProblem(null);
  };

  const more = (id: string) =>
    change(id, (e) => {
      if (!limits) return e;
      if (e.net < 0) return { ...e, net: e.net + 1 };
      if (e.net >= limits.upCap || spent.up >= limits.upPool) return e;
      return { ...e, net: e.net + 1 };
    });
  const fewer = (id: string) =>
    change(id, (e) => {
      if (!limits) return e;
      if (e.net > 0) return { ...e, net: e.net - 1 };
      if (-e.net >= limits.downCap || spent.down >= limits.downPool) return e;
      return { ...e, net: e.net - 1 };
    });

  const save = useCallback(async () => {
    const sent = version.current;
    setSaveState('saving');
    try {
      await api.saveBallot(leagueId, roundIndex, toVotes(entriesRef.current));
      // Only calm down if nothing changed while that was being saved.
      if (version.current === sent) setDirty(false);
      setSaveState('saved');
    } catch (error) {
      setSaveState('error');
      setProblem(error instanceof Error ? error.message : 'Could not save your draft.');
    }
  }, [leagueId, roundIndex]);

  // Drafts are saved a moment after the last change, so nothing is lost if the page is left.
  useEffect(() => {
    if (!dirty || !canEdit || confirming || submitting) return;
    const timer = window.setTimeout(() => void save(), 1200);
    return () => window.clearTimeout(timer);
  }, [dirty, entries, canEdit, confirming, submitting, save]);

  useEffect(() => {
    if (confirming) confirmBox.current?.focus();
  }, [confirming]);

  async function submit() {
    setSubmitting(true);
    setProblem(null);
    try {
      const result = await api.submitBallot(leagueId, roundIndex, votes);
      setLocked(true);
      setConfirming(false);
      setDirty(false);
      if (result.votingClosed) {
        setClosed(true);
        onClosed();
      }
      window.setTimeout(() => doneBox.current?.focus(), 0);
    } catch (error) {
      setConfirming(false);
      setProblem(error instanceof Error ? error.message : 'Could not submit your ballot.');
    } finally {
      setSubmitting(false);
    }
  }

  const upLeft = limits ? limits.upPool - spent.up : 0;
  const downLeft = limits ? limits.downPool - spent.down : 0;
  const progress = limits
    ? ballotProgress(
        votes,
        tracks.map((t) => ({ id: t.id, mine: t.mine })),
        limits,
      )
    : null;
  const needUp = progress?.canGiveMore ? progress.unspentUp : 0;
  const needDown = progress?.canGiveMore ? progress.unspentDown : 0;
  const leftOver = (progress?.unspentUp ?? 0) + (progress?.unspentDown ?? 0);
  const commentOf = (id: string) => comments?.songs.find((s) => s.id === id)?.comment ?? null;

  const helper = check.ok
    ? leftOver > 0
      ? `No song can take more points, so you can submit with ${points(leftOver)} left over. Submitting locks your ballot, so check it first.`
      : 'Every point is spent. Submitting locks your ballot, so check it first.'
    : needUp > 0 || needDown > 0
      ? `Spend every point to submit. Still to spend: ${[
          needUp > 0 ? `${points(needUp)} up` : '',
          needDown > 0 ? `${points(needDown)} down` : '',
        ]
          .filter(Boolean)
          .join(' and ')}.`
      : (check.problems[0]?.message ?? 'Fix the ballot to submit it.');

  return (
    <Deck
      leagueId={leagueId}
      roundIndex={roundIndex}
      tracks={tracks}
      extras={{
        dock:
          state.canVote && limits ? (
            <p className="ballot-left" aria-live="polite">
              <span>
                Up points left: <strong>{upLeft}</strong> of {limits.upPool}
              </span>
              {limits.downPool > 0 && (
                <span>
                  {' '}
                  · Down points left: <strong>{downLeft}</strong> of {limits.downPool}
                </span>
              )}
            </p>
          ) : null,
        row: (t) => {
          const entry = entries[t.id];
          const net = entry?.net ?? 0;
          const theirs = commentOf(t.id);
          return (
            <div className="vote">
              {theirs && <p className="song-comment">“{theirs}”</p>}
              {t.mine ? (
                <p className="row-meta">You cannot score your own song.</p>
              ) : canEdit ? (
                <>
                  <div className="vote-row">
                    <Button
                      onClick={() => fewer(t.id)}
                      disabled={
                        !limits ||
                        (net <= 0 && (-net >= limits.downCap || spent.down >= limits.downPool))
                      }
                      aria-label={`Fewer points for ${t.title}`}
                    >
                      −
                    </Button>
                    <span className="vote-value">
                      <span className="sr-only">Your points for {t.title}: </span>
                      {signed(net)}
                    </span>
                    <Button
                      onClick={() => more(t.id)}
                      disabled={
                        !limits || (net >= 0 && (net >= limits.upCap || spent.up >= limits.upPool))
                      }
                      aria-label={`More points for ${t.title}`}
                    >
                      +
                    </Button>
                  </div>
                  <details className="vote-comment" open={(entry?.comment ?? '') !== ''}>
                    <summary>
                      Comment<span className="sr-only"> on {t.title}</span>
                      {(entry?.comment ?? '') !== '' ? ' (added)' : ''}
                    </summary>
                    <label className="sr-only" htmlFor={`c-${t.id}`}>
                      Your comment on {t.title}
                    </label>
                    <textarea
                      id={`c-${t.id}`}
                      rows={2}
                      maxLength={COMMENT_MAX_LENGTH}
                      value={entry?.comment ?? ''}
                      onChange={(e) => change(t.id, (x) => ({ ...x, comment: e.target.value }))}
                    />
                  </details>
                </>
              ) : state.canVote || locked ? (
                <p className="row-meta">
                  <strong>
                    <span className="sr-only">Your points for {t.title}: </span>
                    {signed(net)}
                  </strong>
                  {(entry?.comment ?? '') !== '' && <> · Your comment: “{entry?.comment}”</>}
                </p>
              ) : null}
            </div>
          );
        },
        after: (
          <section className="ballot-bar" aria-labelledby="ballot-heading">
            <h3 id="ballot-heading">Your ballot</h3>
            {!state.canVote && !locked && <Notice>{state.reason}</Notice>}
            {limits && limits.votable === 0 && state.canVote && !locked && (
              <p>There is nothing here for you to score.</p>
            )}
            {locked && (
              <div ref={doneBox} tabIndex={-1}>
                <Notice kind="ok">
                  Your ballot is submitted and locked.
                  {closed ? ' Everyone has voted, so voting has ended.' : ''}
                </Notice>
              </div>
            )}
            {problem && <Notice kind="error">{problem}</Notice>}
            {canEdit && (
              <>
                <p id="ballot-helper" className="ballot-helper">
                  {helper}
                </p>
                <p className="row-meta" role="status">
                  {saveState === 'saving'
                    ? 'Saving your draft…'
                    : saveState === 'saved' && !dirty
                      ? 'Draft saved.'
                      : dirty
                        ? 'Not saved yet.'
                        : state.ballot
                          ? 'Draft saved.'
                          : ''}
                </p>
                {confirming ? (
                  <div className="panel" ref={confirmBox} tabIndex={-1} role="group">
                    <p>
                      <strong>Lock in your ballot?</strong> You cannot change it after this.
                    </p>
                    <div className="row">
                      <Button kind="primary" busy={submitting} onClick={() => void submit()}>
                        Lock in ballot
                      </Button>
                      <Button onClick={() => setConfirming(false)} disabled={submitting}>
                        Keep editing
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="row">
                    <Button
                      kind="primary"
                      disabled={!check.ok}
                      aria-describedby="ballot-helper"
                      onClick={() => setConfirming(true)}
                    >
                      Submit ballot
                    </Button>
                    <Button onClick={() => void save()} disabled={!dirty || saveState === 'saving'}>
                      Save draft
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        ),
      }}
    />
  );
}
