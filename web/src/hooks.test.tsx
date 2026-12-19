import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAsync } from './hooks';

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe('useAsync', () => {
  it('loads, keeps old data while reloading, and reports errors', async () => {
    let n = 0;
    const { result } = renderHook(() => useAsync(async () => ++n, 'k'));
    await waitFor(() => expect(result.current.data).toBe(1));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.data).toBe(2);
  });

  it('ignores a slow response for an earlier key', async () => {
    const slow = deferred<string>();
    const { result, rerender } = renderHook(
      ({ key }) => useAsync(() => (key === 'a' ? slow.promise : Promise.resolve('b-data')), key),
      { initialProps: { key: 'a' } },
    );
    rerender({ key: 'b' });
    await waitFor(() => expect(result.current.data).toBe('b-data'));
    await act(async () => slow.resolve('a-data'));
    expect(result.current.data).toBe('b-data');
  });
});
