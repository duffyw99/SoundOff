import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { Loading, Notice, Tag } from '../../components/ui';
import { formatDateTime, timeUntil } from '../../format';
import { useAsync, useNow } from '../../hooks';
import { useLeague } from './context';
import { PHASE_LABEL, currentRound, phaseNow } from './roundState';
import { WinnerThemePrompt } from './WinnerThemePrompt';
import type { RoundView } from '@soundoff/shared';

const isAdmin = (role: string) => role === 'owner' || role === 'admin';

/** The league's home: the round that is on now, and what the player needs to do next. */
export function Overview() {
  const { league, waiting } = useLeague();
  const admin = isAdmin(league.role);
  return (
    <div className="stack">
      <h1>{league.name}</h1>
      <p>
        <Tag>{league.role}</Tag>
      </p>
      {admin && waiting > 0 && (
        <Notice>
          {waiting} {waiting === 1 ? 'person is' : 'people are'} waiting to join.{' '}
          <Link to={`/leagues/${league.id}/requests`}>Review requests</Link>
        </Notice>
      )}
      {league.launched ? (
        <Rounds leagueId={league.id} />
      ) : admin ? (
        <p>
          This league has not started yet.{' '}
          <Link to={`/leagues/${league.id}/rounds`}>Launch the league</Link>
        </p>
      ) : (
        <p>This league has not started yet. An admin still needs to launch it.</p>
      )}
    </div>
  );
}

function Rounds({ leagueId }: { leagueId: string }) {
  const rounds = useAsync(() => api.rounds(leagueId), leagueId);
  const now = useNow();
  if (rounds.loading && !rounds.data) return <Loading />;
  if (!rounds.data)
    return <Notice kind="error">{rounds.error?.message ?? 'Could not load the rounds.'}</Notice>;
  const all = rounds.data.rounds;
  const current = currentRound(all, now);
  return (
    <>
      {all
        .filter((r) => r.winnerMayEditTheme)
        .map((r) => (
          <WinnerThemePrompt
            key={r.index}
            leagueId={leagueId}
            round={r}
            onChanged={() => void rounds.reload()}
            onStale={() => void rounds.reload()}
          />
        ))}
      {current && <Current leagueId={leagueId} round={current} now={now} />}
      <section className="group" aria-labelledby="all-rounds">
        <h2 id="all-rounds">All rounds</h2>
        <ul className="rows">
          {all.map((round) => {
            const phase = phaseNow(round, now);
            return (
              <li className="row" key={round.index}>
                <div className="row-head">
                  <span className="row-name">
                    {phase === 'scheduled' && !round.winnerMayEditTheme ? (
                      `Round ${round.index}`
                    ) : (
                      <Link to={`/leagues/${leagueId}/rounds/${round.index}`}>
                        Round {round.index}
                      </Link>
                    )}
                  </span>
                  <Tag>{PHASE_LABEL[phase]}</Tag>
                </div>
                <p className="row-meta">
                  {round.theme && phase !== 'scheduled'
                    ? round.theme.title
                    : phase === 'scheduled'
                      ? `Opens ${formatDateTime(round.submissionOpensAt, now)}`
                      : 'No theme'}
                </p>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function Current({ leagueId, round, now }: { leagueId: string; round: RoundView; now: Date }) {
  const phase = phaseNow(round, now);
  const target = `/leagues/${leagueId}/rounds/${round.index}`;
  // Only a round taking songs needs to know whether the player has submitted.
  const mine = useAsync(
    async () => (phase === 'submission' ? api.mySongs(leagueId, round.index) : undefined),
    `${leagueId}:${round.index}:${phase}`,
  );

  let next: ReactNode;
  if (phase === 'scheduled') {
    next = (
      <p>
        Round {round.index} opens {formatDateTime(round.submissionOpensAt, now)}, in{' '}
        {timeUntil(round.submissionOpensAt, now)}.
      </p>
    );
  } else if (phase === 'submission') {
    if (mine.loading && !mine.data) next = <Loading />;
    else if (mine.data && mine.data.submissions.length >= mine.data.limit) {
      next = (
        <>
          <p>
            <strong>Your {mine.data.limit === 1 ? 'song is' : 'songs are'} in.</strong> You can
            still swap or edit for {timeUntil(round.submissionClosesAt, now)}.
          </p>
          <Link className="btn" to={target}>
            See {mine.data.limit === 1 ? 'your song' : 'your songs'}
          </Link>
        </>
      );
    } else {
      next = (
        <>
          <p>
            <strong>Pick your song.</strong> {timeUntil(round.submissionClosesAt, now)} left.
          </p>
          <Link className="btn btn-primary" to={target}>
            Submit a song
          </Link>
        </>
      );
    }
  } else if (phase === 'voting') {
    next = (
      <>
        <p>Submissions are closed. Voting closes {formatDateTime(round.votingClosesAt, now)}.</p>
        <Link className="btn" to={target}>
          Open round {round.index}
        </Link>
      </>
    );
  } else {
    next = <p>That was the last round.</p>;
  }

  return (
    <section className="panel" aria-labelledby="current-round">
      <h2 id="current-round">
        Round {round.index}{' '}
        <Tag kind={phase === 'submission' || phase === 'voting' ? 'ok' : undefined}>
          {PHASE_LABEL[phase]}
        </Tag>
      </h2>
      {round.theme && phase !== 'scheduled' && <p className="theme-title">{round.theme.title}</p>}
      {next}
    </section>
  );
}
