import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * Runs `load` and keeps its result. Old data stays visible while reloading, is dropped when `key`
 * changes, and a slow response for an earlier key or call never overwrites a newer one.
 */
export function useAsync<T>(load: () => Promise<T>, key: string): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const run = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const result = await loadRef.current();
      if (id !== latest.current) return;
      setData(result);
      setError(undefined);
    } catch (e) {
      if (id !== latest.current) return;
      setError(e as Error);
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setData(undefined);
    setError(undefined);
    void run();
    const counter = latest;
    return () => {
      counter.current++;
    };
  }, [key, run]);

  return { data, error, loading, reload: run };
}

/**
 * The current time, refreshed every `intervalMs` and whenever the page becomes visible again, so a
 * countdown is right after the phone has been asleep.
 */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
  return now;
}
