import { Link } from 'react-router-dom';
import { SignedOutPanel } from '../components/guards';
import { Button, Loading, Notice, Tag } from '../components/ui';
import { timeLeft } from '../format';
import { useSession } from '../session';
import { usePageTitle } from '../title';

export function Home() {
  usePageTitle('');
  const { state, refresh } = useSession();

  if (state.status === 'loading') return <Loading />;
  if (state.status === 'error') {
    return (
      <div className="stack">
        <Notice kind="error">{state.message}</Notice>
        <Button onClick={() => void refresh()}>Try again</Button>
      </div>
    );
  }
  if (state.status === 'signedOut') return <SignedOutPanel />;

  const { me } = state;
  return (
    <div>
      <h1>Your leagues</h1>
      {me.leagues.length === 0 ? (
        <p className="empty">You are not in any leagues yet.</p>
      ) : (
        <ul className="rows">
          {me.leagues.map((league) => (
            <li className="row" key={league.id}>
              <div className="row-head">
                <Link className="row-name" to={`/leagues/${league.id}`}>
                  {league.name}
                </Link>
                <span>
                  <Tag>{league.role}</Tag>
                  {!!league.pendingRequests && (
                    <>
                      {' '}
                      <Link to={`/leagues/${league.id}/requests`}>
                        <Tag kind="waiting">{league.pendingRequests} waiting</Tag>
                      </Link>
                    </>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {me.canCreateLeagues && (
        <p style={{ marginTop: '1.2rem' }}>
          <Link to="/leagues/new">Create a league</Link>
        </p>
      )}

      {me.requests.length > 0 && (
        <section className="group">
          <h2>Your requests</h2>
          <ul className="rows">
            {me.requests.map((request) => (
              <li className="row" key={request.leagueId}>
                <div className="row-head">
                  <span className="row-name">{request.leagueName}</span>
                  <span className="row-meta">
                    {request.status === 'pending' &&
                      `Waiting for approval · ${timeLeft(request.expiresAt)}`}
                    {request.status === 'declined' && 'Not approved'}
                    {request.status === 'expired' &&
                      'Expired. Open the invite link again to ask again.'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
