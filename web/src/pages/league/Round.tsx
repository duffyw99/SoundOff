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
import { Listening } from './Listening';
import { Submissions } from './Submissions';
import { WinnerThemePrompt } from './WinnerThemePrompt';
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
      onChanged={() => void rounds.reload()}
    />
  );
}

function RoundDetail({
  leagueId,
  leagueName,
  round,
  onStale,
  onChanged,
}: {
  leagueId: string;
  leagueName: string;
  round: RoundView;
  onStale: () => void;
  onChanged: () => void;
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

      {round.winnerMayEditTheme && (
        <WinnerThemePrompt
          leagueId={leagueId}
          round={round}
          onChanged={onChanged}
          onStale={onStale}
        />
      )}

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
        <Listening leagueId={leagueId} roundIndex={round.index} />
      )}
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

/**
 * Once submissions close, everyone in the league sees every song, with no names. Who picked what
 * shows only after the reveal. The server decides what each person may see; this just lists it.
 * Voting itself arrives in a later update.
 */
function AfterSubmissions({
  leagueId,
  round,
  phase,
}: {
  leagueId: string;
  round: RoundView;
  phase: 'voting' | 'revealed';
}) {
  const songs = useAsync(
    () => api.roundSongs(leagueId, round.index),
    `${leagueId}:${round.index}:${phase}:songs`,
  );
  const list = songs.data?.songs ?? [];
  return (
    <section className="group" aria-labelledby="round-songs">
      <h2 id="round-songs">Songs in this round</h2>
      {songs.loading && !songs.data && <Loading label="Loading the songs…" />}
      {songs.error && !songs.data && (
        <>
          <Notice kind="error">{songs.error.message}</Notice>
          <Button onClick={() => void songs.reload()}>Try again</Button>
        </>
      )}
      {songs.data && list.length === 0 && <p>Nobody submitted a song in this round.</p>}
      {list.length > 0 && (
        <p className="row-meta">
          {list.length} {list.length === 1 ? 'song' : 'songs'}.{' '}
          {phase === 'voting'
            ? 'Nobody’s name is shown until the reveal.'
            : 'Here is who picked what.'}
        </p>
      )}
      <div className="stack">
        {list.map((song) => (
          <SongCard key={song.id} song={song} heading="h3">
            {(song.mine || song.submitter) && (
              <p className="row-meta">
                {song.mine && <Tag>Your pick</Tag>}
                {song.mine && song.submitter ? ' ' : ''}
                {song.submitter && !song.mine && `Picked by ${song.submitter.displayName}`}
              </p>
            )}
          </SongCard>
        ))}
      </div>
      <p className="row-meta">
        {phase === 'voting'
          ? 'Voting opens up in a coming update.'
          : 'Scores arrive in a coming update.'}
      </p>
    </section>
  );
}
