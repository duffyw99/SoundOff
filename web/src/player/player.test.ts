import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Config = {
  videoId: string;
  width: string;
  height: string;
  playerVars: Record<string, unknown>;
  events: {
    onReady(): void;
    onStateChange(e: { data: number }): void;
    onError(e: { data: number }): void;
  };
};

/** A stand-in for YouTube's `YT.Player` that is ready as soon as it is made. */
function installYT(over: { currentTime?: () => number; destroy?: () => void } = {}) {
  const made: { config: Config; element: HTMLElement; loadVideoById: ReturnType<typeof vi.fn> }[] =
    [];
  class Player {
    loadVideoById = vi.fn();
    getCurrentTime = over.currentTime ?? (() => 7.5);
    destroy = over.destroy ?? vi.fn();
    constructor(element: HTMLElement, config: Config) {
      made.push({ config, element, loadVideoById: this.loadVideoById });
      queueMicrotask(() => config.events.onReady());
    }
  }
  window.YT = { Player } as unknown as typeof window.YT;
  return made;
}

beforeEach(() => {
  vi.resetModules();
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
  document.head.querySelectorAll('script').forEach((s) => s.remove());
});
afterEach(() => vi.useRealTimers());

const load = async () => (await import('./player')).youtubePlayerFactory;
const opts = (over: Record<string, unknown> = {}) => ({
  videoId: 'abc',
  startSeconds: 12.9,
  onState: vi.fn(),
  onError: vi.fn(),
  ...over,
});

describe('the YouTube player wrapper', () => {
  it('makes a player that fills its frame, plays inside the page, and starts where it was told', async () => {
    const made = installYT();
    const create = (await load()).create;
    const host = document.createElement('div');
    const o = opts();
    await create(host, o);
    expect(made).toHaveLength(1);
    expect(made[0]?.element).toBe(host);
    expect(made[0]?.config).toMatchObject({
      videoId: 'abc',
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, start: 12, rel: 0, origin: window.location.origin },
    });
  });

  it('passes the player’s state and error events on', async () => {
    const made = installYT();
    const o = opts();
    await (await load()).create(document.createElement('div'), o);
    made[0]?.config.events.onStateChange({ data: 0 });
    made[0]?.config.events.onError({ data: 150 });
    expect(o.onState).toHaveBeenCalledWith(0);
    expect(o.onError).toHaveBeenCalledWith(150);
  });

  it('plays a video, reports the seconds, and survives a player that has gone', async () => {
    const made = installYT();
    const handle = await (await load()).create(document.createElement('div'), opts());
    handle.play('next');
    expect(made[0]?.loadVideoById).toHaveBeenCalledWith('next');
    expect(handle.seconds()).toBe(7.5);

    vi.resetModules();
    installYT({
      currentTime: () => {
        throw new Error('gone');
      },
      destroy: () => {
        throw new Error('gone');
      },
    });
    const broken = await (await load()).create(document.createElement('div'), opts());
    expect(broken.seconds()).toBe(0);
    expect(() => broken.destroy()).not.toThrow();
  });

  it('loads YouTube’s script once, and waits for it to say it is ready', async () => {
    const factory = await load();
    const first = factory.create(document.createElement('div'), opts());
    const second = factory.create(document.createElement('div'), opts());
    const scripts = [...document.head.querySelectorAll('script')];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe('https://www.youtube.com/iframe_api');
    installYT();
    window.onYouTubeIframeAPIReady?.();
    await expect(first).resolves.toBeDefined();
    await expect(second).resolves.toBeDefined();
  });

  it('gives up when the script cannot be loaded, and tries again next time', async () => {
    const factory = await load();
    const failed = factory.create(document.createElement('div'), opts());
    (document.head.querySelector('script') as HTMLScriptElement).onerror?.(new Event('error'));
    await expect(failed).rejects.toThrow();
    const again = factory.create(document.createElement('div'), opts());
    expect(document.head.querySelectorAll('script')).toHaveLength(2);
    installYT();
    window.onYouTubeIframeAPIReady?.();
    await expect(again).resolves.toBeDefined();
  });

  it('gives up when the script never answers', async () => {
    vi.useFakeTimers();
    const failed = (await load()).create(document.createElement('div'), opts());
    const caught = failed.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await caught).toMatch(/could not be loaded/);
  });
});
