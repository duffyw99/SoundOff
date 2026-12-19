import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { SongCard } from '../../components/SongCard';
import { Button, Loading, Notice, Tag } from '../../components/ui';
import { formatDateTime, timeUntil } from '../../format';
import { useAsync, useNow } from '../../hooks';
import { usePageTitle } from '../../title';
import { useLeague } from './context';
import { PHASE_LABEL, phaseNow } from './roundState';
import { Submissions } from './Submissions';
import type { RoundView } from '@soundoff/shared';

/** One round, for any member: its theme, how long is left, and the player's own songs. */
export function RoundPage() {
  const { league } = useLeague();
  const { index = '' } = useParams();
  const rounds = useAsync(() => api.rounds(league.id), league.id);
  const round = rounds.data?.rounds.find((r) => String(r.index) === index);
  usePageTitle(round ? `Round ${round.index}` : 'Round');

  if (rounds.loading && !rounds.data) return <Loading />;
  if (!rounds.data) {
    return (
      <div className="stack">
        <h1>Round</h1>
        <Notice kind="error">{rounds.error?.message ?? 'Could not load this round.'}</Notice>
        <Button onClick={() => void rounds.reload()}>Try again</Button>
      </div>
    );
  }
  if (!round) {
    return (
      <div className="stack">
        <h1>Round not found</h1>
        <p>
          <Link to={`/leagues/${league.id}`}>Back to {league.name}</Link>
        </p>
      </div>
    );
  }
  return (
    <RoundDetail
      leagueId={league.id}
      leagueName={league.name}
      round={round}
      onStale={() => void rounds.reload()}
    />
  );
}

function RoundDetail({
  leagueId,
  leagueName,
  round,
  onStale,
}: {
  leagueId: string;
  leagueName: string;
  round: RoundView;
  onStale: () => void;
}) {
  const now = useNow();
  const phase = phaseNow(round, now);

  // When the clock passes a deadline, fetch the round again so the theme and phase are the
  // server's. Once per change, so a device clock that runs ahead cannot cause a loop.
  const asked = useRef('');
  useEffect(() => {
    const key = `${round.version}:${phase}`;
    if (phase !== round.phase && asked.current !== key) {
      asked.current = key;
      onStale();
    }
  }, [phase, round.phase, round.version, onStale]);

  return (
    <div className="stack">
      <p className="row-meta">
        <Link to={`/leagues/${leagueId}`}>{leagueName}</Link>
      </p>
      <h1>Round {round.index}</h1>
      <p>
        <Tag kind={phase === 'submission' || phase === 'voting' ? 'ok' : undefined}>
          {PHASE_LABEL[phase]}
        </Tag>
      </p>

      <section className="panel theme-panel" aria-labelledby="theme-heading">
        <h2 id="theme-heading">Theme</h2>
        {round.theme ? (
          <>
            <p className="theme-title">{round.theme.title}</p>
            {round.theme.description && <p>{round.theme.description}</p>}
          </>
        ) : phase === 'scheduled' ? (
          <p>The theme appears when the round opens.</p>
        ) : (
          <p>No theme was set for this round.</p>
        )}
      </section>

      <Timeline round={round} phase={phase} now={now} />

      {phase === 'submission' && <Submissions leagueId={leagueId} roundIndex={round.index} />}
      {(phase === 'voting' || phase === 'revealed') && (
        <AfterSubmissions leagueId={leagueId} round={round} phase={phase} />
      )}
    </div>
  );
}

function Timeline({
  round,
  phase,
  now,
}: {
  round: RoundView;
  phase: ReturnType<typeof phaseNow>;
  now: Date;
}) {
  const at = (iso: string) => <time dateTime={iso}>{formatDateTime(iso, now)}</time>;
  switch (phase) {
    case 'scheduled':
      return (
        <p>
          Opens {at(round.submissionOpensAt)}, in {timeUntil(round.submissionOpensAt, now)}.
        </p>
      );
    case 'submission':
      return (
        <p>
          <strong>{timeUntil(round.submissionClosesAt, now)} left</strong> to submit. Songs close{' '}
          {at(round.submissionClosesAt)}.
        </p>
      );
    case 'voting':
      return (
        <p>
          Submissions are closed. Voting closes {at(round.votingClosesAt)}, in{' '}
          {timeUntil(round.votingClosesAt, now)}.
        </p>
      );
    case 'revealed':
      return <p>This round closed {at(round.votingClosesAt)}.</p>;
  }
}

/** Once submissions close, the player can still see their own pick. Voting arrives in a later update. */
function AfterSubmissions({
  leagueId,
  round,
  phase,
}: {
  leagueId: string;
  round: RoundView;
  phase: 'voting' | 'revealed';
}) {
  const mine = useAsync(
    () => api.mySongs(leagueId, round.index),
    `${leagueId}:${round.index}:after`,
  );
  return (
    <section className="group" aria-labelledby="your-songs-after">
      <h2 id="your-songs-after">Your {mine.data?.limit === 1 ? 'song' : 'songs'}</h2>
      {mine.loading && !mine.data && <Loading label="Loading your songs…" />}
      {mine.error && !mine.data && <Notice kind="error">{mine.error.message}</Notice>}
      {mine.data && mine.data.submissions.length === 0 && (
        <p>You did not submit a song in this round.</p>
      )}
      <div className="stack">
        {mine.data?.submissions.map((song) => (
          <SongCard key={song.id} song={song} heading="h3" />
        ))}
      </div>
      <p className="row-meta">
        {phase === 'voting'
          ? 'Voting opens up in a coming update. Nobody’s picks are shown until the reveal.'
          : 'The reveal opens up in a coming update.'}
      </p>
    </section>
  );
}
