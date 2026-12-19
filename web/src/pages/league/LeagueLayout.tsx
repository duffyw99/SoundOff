import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Navigate, Outlet, useParams } from 'react-router-dom';
import { api, ApiError } from '../../api';
import { Loading, Tag } from '../../components/ui';
import { useAsync } from '../../hooks';
import { usePageTitle } from '../../title';
import { useLeague } from './context';
import type { LeagueContext } from './context';

const isAdmin = (role: string) => role === 'owner' || role === 'admin';

export function LeagueLayout() {
  const { leagueId = '' } = useParams();
  const league = useAsync(() => api.league(leagueId), leagueId);
  const [waiting, setWaiting] = useState(0);
  const role = league.data?.role;

  const reloadWaiting = useCallback(async () => {
    if (!role || !isAdmin(role)) return setWaiting(0);
    try {
      setWaiting((await api.requests(leagueId)).length);
    } catch {
      // The count is a convenience; the Requests tab shows real errors.
    }
  }, [leagueId, role]);

  useEffect(() => {
    void reloadWaiting();
  }, [reloadWaiting]);

  usePageTitle(league.data?.name ?? '');

  if (league.loading && !league.data) return <Loading />;
  if (league.error || !league.data) {
    const missing = league.error instanceof ApiError && league.error.status === 404;
    return (
      <div className="stack">
        <h1>{missing ? 'League not found' : 'Something went wrong'}</h1>
        <p>
          {missing
            ? 'This league does not exist, or you are not a member of it.'
            : (league.error?.message ?? '')}
        </p>
        <Link to="/">Back to home</Link>
      </div>
    );
  }

  const data = league.data;
  const admin = isAdmin(data.role);
  const base = `/leagues/${leagueId}`;
  const tabsTarget = document.getElementById('band-tabs');
  const tabs = (
    <nav className="tabs" aria-label={`${data.name} sections`}>
      {admin && (
        <NavLink className="tab" to={`${base}/requests`}>
          Requests
          {waiting > 0 && (
            <>
              {' '}
              <Tag kind="waiting">
                {waiting}
                <span className="sr-only"> waiting</span>
              </Tag>
            </>
          )}
        </NavLink>
      )}
      {admin && (
        <NavLink className="tab" to={`${base}/rounds`}>
          Rounds
        </NavLink>
      )}
      <NavLink className="tab" to={`${base}/members`}>
        Members
      </NavLink>
      {admin && (
        <NavLink className="tab" to={`${base}/invite`}>
          Invite
        </NavLink>
      )}
      {admin && (
        <NavLink className="tab" to={`${base}/settings`}>
          Settings
        </NavLink>
      )}
    </nav>
  );

  const context: LeagueContext = {
    league: data,
    reload: league.reload,
    waiting,
    reloadWaiting,
  };

  return (
    <>
      {tabsTarget ? createPortal(tabs, tabsTarget) : tabs}
      <Outlet context={context} />
    </>
  );
}

/** Admin-only screens: other members are sent to the league overview. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { league } = useLeague();
  if (!isAdmin(league.role)) return <Navigate to={`/leagues/${league.id}`} replace />;
  return <>{children}</>;
}
