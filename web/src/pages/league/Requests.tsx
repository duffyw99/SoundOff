import { useState } from 'react';
import { api } from '../../api';
import { Button, Loading, Notice } from '../../components/ui';
import { endsSoon, formatDate, timeAgo, timeLeft } from '../../format';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { usePageTitle } from '../../title';
import { useLeague } from './context';

export function Requests() {
  usePageTitle('Requests');
  const { league, reloadWaiting } = useLeague();
  const { refresh } = useSession();
  const pending = useAsync(() => api.requests(league.id), league.id);
  const blocked = useAsync(() => api.blocked(league.id), league.id);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');

  async function act(action: () => Promise<unknown>) {
    if (locked) return;
    setLocked(true);
    setError('');
    try {
      await action();
      setConfirming(null);
    } catch (e) {
      setError((e as Error).message);
    }
    await Promise.all([pending.reload(), blocked.reload(), reloadWaiting(), refresh()]);
    setLocked(false);
  }

  const now = new Date();
  return (
    <div>
      <h1>Requests</h1>
      {error && <Notice kind="error">{error}</Notice>}
      {pending.error && <Notice kind="error">{pending.error.message}</Notice>}
      {pending.loading && !pending.data ? (
        <Loading />
      ) : pending.data?.length === 0 ? (
        <p className="empty">No one is waiting. Share your invite link to get requests.</p>
      ) : (
        <ul className="rows">
          {pending.data?.map((request) => (
            <li className="row" key={request.userId}>
              <div className="row-head">
                <span className="row-name">{request.displayName}</span>
                <span className="row-meta">asked {timeAgo(request.createdAt, now)}</span>
              </div>
              <p className={endsSoon(request.expiresAt, now) ? 'soon row-meta' : 'row-meta'}>
                {timeLeft(request.expiresAt, now)}
              </p>
              {confirming === request.userId ? (
                <div className="row-confirm">
                  <p>
                    Block {request.displayName}? They will not be able to ask again from this
                    browser. You can undo this later.
                  </p>
                  <div className="actions">
                    <Button
                      kind="danger"
                      disabled={locked}
                      onClick={() => void act(() => api.block(league.id, request.userId))}
                    >
                      Block {request.displayName}
                    </Button>
                    <Button disabled={locked} onClick={() => setConfirming(null)}>
                      Keep waiting
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="actions">
                  <Button
                    kind="primary"
                    disabled={locked}
                    onClick={() => void act(() => api.approve(league.id, request.userId))}
                  >
                    Approve {request.displayName}
                  </Button>
                  <Button disabled={locked} onClick={() => setConfirming(request.userId)}>
                    Block {request.displayName}…
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <details className="fold">
        <summary>Blocked ({blocked.data?.length ?? 0})</summary>
        {blocked.data?.length === 0 && <p className="empty">No one is blocked.</p>}
        <ul className="rows">
          {blocked.data?.map((person) => (
            <li className="row" key={person.userId}>
              <div className="row-head">
                <span className="row-name">{person.displayName}</span>
                {person.decidedAt && (
                  <span className="row-meta">blocked {formatDate(person.decidedAt)}</span>
                )}
              </div>
              <div className="actions">
                <Button
                  disabled={locked}
                  onClick={() => void act(() => api.unblock(league.id, person.userId))}
                >
                  Unblock {person.displayName}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
