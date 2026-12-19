import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { RecoveryPanel } from '../components/RecoveryPanel';
import { Button, Field, Loading, Notice } from '../components/ui';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { usePageTitle } from '../title';

type Outcome =
  | { kind: 'pending'; leagueName: string }
  | { kind: 'declined'; leagueName: string }
  | { kind: 'member'; leagueName: string; leagueId?: string }
  | { kind: 'recovery'; leagueName: string; token: string };

export function Join() {
  usePageTitle('Join a league');
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { state, refresh } = useSession();
  const invite = useAsync(() => api.invite(token), token);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const signedIn = state.status === 'ready';

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.requestToJoin(token, signedIn ? undefined : name);
      await refresh();
      if (result.recoveryToken) {
        setOutcome({
          kind: 'recovery',
          leagueName: result.leagueName,
          token: result.recoveryToken,
        });
      } else if (result.status === 'member') {
        setOutcome({ kind: 'member', leagueName: result.leagueName, leagueId: result.leagueId });
      } else {
        setOutcome({ kind: result.status, leagueName: result.leagueName });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (invite.loading && !invite.data) return <Loading />;
  if (invite.error) {
    const missing = invite.error instanceof ApiError && invite.error.status === 404;
    return (
      <div className="stack">
        <h1>{missing ? 'This invite link does not work' : 'Something went wrong'}</h1>
        <p>
          {missing
            ? 'It may have been turned off or replaced. Ask the person who sent it for a new one.'
            : invite.error.message}
        </p>
      </div>
    );
  }
  const leagueName = invite.data?.leagueName ?? '';

  if (outcome?.kind === 'recovery') {
    return (
      <RecoveryPanel
        token={outcome.token}
        onContinue={() => setOutcome({ kind: 'pending', leagueName: outcome.leagueName })}
      />
    );
  }
  if (outcome?.kind === 'pending') {
    return (
      <div className="stack">
        <h1>Request sent</h1>
        <Notice kind="ok">
          Your request to join {outcome.leagueName} is waiting for an admin to approve it. It stays
          open for 30 days.
        </Notice>
        <p>Come back to this site later to see whether you were approved.</p>
        <Link to="/">Go to home</Link>
      </div>
    );
  }
  if (outcome?.kind === 'declined') {
    return (
      <div className="stack">
        <h1>Not approved</h1>
        <p>You were not approved to join {outcome.leagueName}.</p>
      </div>
    );
  }
  if (outcome?.kind === 'member') {
    return (
      <div className="stack">
        <h1>You are already in</h1>
        <p>You are already a member of {outcome.leagueName}.</p>
        <Button
          kind="primary"
          onClick={() => navigate(outcome.leagueId ? `/leagues/${outcome.leagueId}` : '/')}
        >
          Open league
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="stack">
      <h1>Join {leagueName}</h1>
      <p>
        An admin of this league has to approve you before you can see anything. Your request stays
        open for 30 days.
      </p>
      {error && <Notice kind="error">{error}</Notice>}
      {!signedIn && (
        <Field label="Your name" hint="The admin will see this when deciding.">
          {(props) => (
            <input
              {...props}
              type="text"
              autoComplete="nickname"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
      )}
      <Button type="submit" kind="primary" busy={busy}>
        Ask to join
      </Button>
    </form>
  );
}
