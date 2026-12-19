import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireSignIn } from './components/guards';
import { Home } from './pages/Home';
import { Join } from './pages/Join';
import { NewLeague } from './pages/NewLeague';
import { NotFound } from './pages/NotFound';
import { Recover } from './pages/Recover';
import { Setup } from './pages/Setup';
import { AdminOnly, LeagueLayout } from './pages/league/LeagueLayout';
import { Overview } from './pages/league/Overview';
import { RoundPage } from './pages/league/Round';
import { Invite } from './pages/league/Invite';
import { Members } from './pages/league/Members';
import { Requests } from './pages/league/Requests';
import { Rounds } from './pages/league/Rounds';
import { Settings } from './pages/league/Settings';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="setup" element={<Setup />} />
        <Route path="join/:token" element={<Join />} />
        <Route path="recover/:token" element={<Recover />} />
        <Route
          path="leagues/new"
          element={
            <RequireSignIn>
              <NewLeague />
            </RequireSignIn>
          }
        />
        <Route
          path="leagues/:leagueId"
          element={
            <RequireSignIn>
              <LeagueLayout />
            </RequireSignIn>
          }
        >
          <Route index element={<Overview />} />
          <Route path="rounds/:index" element={<RoundPage />} />
          <Route
            path="requests"
            element={
              <AdminOnly>
                <Requests />
              </AdminOnly>
            }
          />
          <Route path="members" element={<Members />} />
          <Route
            path="rounds"
            element={
              <AdminOnly>
                <Rounds />
              </AdminOnly>
            }
          />
          <Route
            path="invite"
            element={
              <AdminOnly>
                <Invite />
              </AdminOnly>
            }
          />
          <Route
            path="settings"
            element={
              <AdminOnly>
                <Settings />
              </AdminOnly>
            }
          />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
