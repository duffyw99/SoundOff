import { useState } from 'react';
import type { LeagueRole } from '@soundoff/shared';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { Button, Loading, Notice, Tag } from '../../components/ui';
import { formatDate } from '../../format';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { usePageTitle } from '../../title';
import { useLeague } from './context';

export interface MemberPermissions {
  canRemove: boolean;
  canChangeRole: boolean;
  canLeave: boolean;
}

/** What the viewer may do to `target`. The server enforces the same rules. */
export function memberPermissions(
  viewerRole: LeagueRole,
  viewerId: string,
  target: { userId: string; role: LeagueRole },
): MemberPermissions {
  const self = viewerId === target.userId;
  const viewerAdmin = viewerRole === 'owner' || viewerRole === 'admin';
  return {
    canLeave: self && viewerRole !== 'owner',
    canRemove:
      !self &&
      viewerAdmin &&
      target.role !== 'owner' &&
      (viewerRole === 'owner' || target.role === 'member'),
    canChangeRole: !self && viewerRole === 'owner' && target.role !== 'owner',
  };
}

export function Members() {
  usePageTitle('Members');
  const { league } = useLeague();
  const { state, refresh } = useSession();
  const navigate = useNavigate();
  const members = useAsync(() => api.members(league.id), league.id);
  const [removing, setRemoving] = useState<string | null>(null);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');

  const viewerId = state.status === 'ready' ? state.me.user.id : '';

  async function act(action: () => Promise<unknown>, after?: () => void) {
    if (locked) return;
    setLocked(true);
    setError('');
    try {
      await action();
      setRemoving(null);
      setLeaving(false);
      after?.();
      if (!after) await members.reload();
    } catch (e) {
      setError((e as Error).message);
    }
    setLocked(false);
  }

  return (
    <div>
      <h1>Members</h1>
      {error && <Notice kind="error">{error}</Notice>}
      {members.error && <Notice kind="error">{members.error.message}</Notice>}
      {members.loading && !members.data ? (
        <Loading />
      ) : (
        <ul className="rows">
          {members.data?.map((member) => {
            const can = memberPermissions(league.role, viewerId, member);
            return (
              <li className="row" key={member.userId}>
                <div className="row-head">
                  <span className="row-name">
                    {member.displayName}
                    {member.userId === viewerId && ' (you)'}
                  </span>
                  <span>
                    <Tag>{member.role}</Tag>
                  </span>
                </div>
                <p className="row-meta">joined {formatDate(member.joinedAt)}</p>

                {removing === member.userId ? (
                  <div className="row-confirm">
                    <p>
                      Remove {member.displayName} from {league.name}?
                    </p>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={alsoBlock}
                        onChange={(e) => setAlsoBlock(e.target.checked)}
                      />
                      <span>Also block them so they cannot ask to join again.</span>
                    </label>
                    <div className="actions">
                      <Button
                        kind="danger"
                        disabled={locked}
                        onClick={() =>
                          void act(() => api.removeMember(league.id, member.userId, alsoBlock))
                        }
                      >
                        Remove {member.displayName}
                      </Button>
                      <Button disabled={locked} onClick={() => setRemoving(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="actions">
                    {can.canChangeRole && (
                      <Button
                        disabled={locked}
                        onClick={() =>
                          void act(() =>
                            api.setRole(
                              league.id,
                              member.userId,
                              member.role === 'admin' ? 'member' : 'admin',
                            ),
                          )
                        }
                      >
                        {member.role === 'admin' ? 'Make member' : 'Make admin'}
                        <span className="sr-only"> {member.displayName}</span>
                      </Button>
                    )}
                    {can.canRemove && (
                      <Button
                        disabled={locked}
                        onClick={() => {
                          setAlsoBlock(false);
                          setRemoving(member.userId);
                        }}
                      >
                        Remove {member.displayName}…
                      </Button>
                    )}
                    {can.canLeave && !leaving && (
                      <Button disabled={locked} onClick={() => setLeaving(true)}>
                        Leave league…
                      </Button>
                    )}
                    {can.canLeave && leaving && (
                      <div className="row-confirm">
                        <p>Leave {league.name}? You would need a new request to come back.</p>
                        <div className="actions">
                          <Button
                            kind="danger"
                            disabled={locked}
                            onClick={() =>
                              void act(
                                () => api.leave(league.id),
                                () => {
                                  void refresh().then(() => navigate('/'));
                                },
                              )
                            }
                          >
                            Leave {league.name}
                          </Button>
                          <Button disabled={locked} onClick={() => setLeaving(false)}>
                            Stay
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
