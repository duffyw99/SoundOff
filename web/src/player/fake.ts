import { vi } from 'vitest';
import type { PlayerFactory, PlayerHandle, PlayerOptions } from './player';

/** A stand-in for the YouTube player: records what the screen asks of it, and lets a test push events. */
export function fakePlayer(options: { failToLoad?: boolean } = {}) {
  const made: Array<{
    options: PlayerOptions;
    host: HTMLElement;
    play: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    setSeconds(n: number): void;
  }> = [];
  const factory: PlayerFactory = {
    async create(host, opts) {
      if (options.failToLoad) throw new Error('blocked');
      let seconds = 0;
      const play = vi.fn();
      const destroy = vi.fn();
      const handle: PlayerHandle = { play, seconds: () => seconds, destroy };
      made.push({
        options: opts,
        host,
        play,
        destroy,
        setSeconds: (n) => {
          seconds = n;
        },
      });
      return handle;
    },
  };
  return {
    factory,
    made,
    get last() {
      const p = made[made.length - 1];
      if (!p) throw new Error('no player was made');
      return p;
    },
  };
}
