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
