import { useOutletContext } from 'react-router-dom';
import type { LeagueView } from '@soundoff/shared';

export interface LeagueContext {
  league: LeagueView;
  reload: () => Promise<void>;
  /** Number of join requests waiting (admins only). */
  waiting: number;
  reloadWaiting: () => Promise<void>;
}

export const useLeague = () => useOutletContext<LeagueContext>();
