/**
 * A thin wrapper around the YouTube IFrame Player API (https://www.youtube.com/iframe_api), so the
 * rest of the app never touches `window.YT` and tests can swap in a fake. The embed is always
 * visible: nothing here hides or shrinks it (rule 6 in CLAUDE.md).
 */

export interface PlayerHandle {
  /** Starts a video now. Used when someone taps a track, or one ends and the next begins. */
  play(videoId: string): void;
  /** The seconds played of the current video, for remembering where someone was. */
  seconds(): number;
  destroy(): void;
}

export interface PlayerOptions {
  /** Loaded but not started, because browsers do not allow sound until someone taps. */
  videoId: string;
  startSeconds: number;
  /** YouTube's state codes; 0 means the video ended. */
  onState(state: number): void;
  /** YouTube's error codes: 2, 5, 100, 101 and 150. */
  onError(code: number): void;
}

export interface PlayerFactory {
  /** Resolves with a handle once the player is ready, or rejects if it could not be loaded. */
  create(host: HTMLElement, options: PlayerOptions): Promise<PlayerHandle>;
}

export const STATE_ENDED = 0;

// ------------------------------------------------------------------------------ the real one

interface YTPlayer {
  loadVideoById(videoId: string): void;
  getCurrentTime(): number;
  destroy(): void;
}
interface YTNamespace {
  Player: new (
    element: HTMLElement,
    config: {
      width: string;
      height: string;
      videoId: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady(): void;
        onStateChange(event: { data: number }): void;
        onError(event: { data: number }): void;
      };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: Partial<YTNamespace>;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_URL = 'https://www.youtube.com/iframe_api';
const LOAD_TIMEOUT_MS = 15_000;
let apiLoading: Promise<YTNamespace> | null = null;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT as YTNamespace);
  if (apiLoading) return apiLoading;
  apiLoading = new Promise<YTNamespace>((resolve, reject) => {
    const fail = () => {
      apiLoading = null;
      reject(new Error('The YouTube player could not be loaded.'));
    };
    const timer = window.setTimeout(fail, LOAD_TIMEOUT_MS);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      previous?.();
      resolve(window.YT as YTNamespace);
    };
    const script = document.createElement('script');
    script.src = API_URL;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    document.head.appendChild(script);
  });
  return apiLoading;
}

export const youtubePlayerFactory: PlayerFactory = {
  async create(host, options) {
    const YT = await loadApi();
    return new Promise<PlayerHandle>((resolve) => {
      const player = new YT.Player(host, {
        width: '100%',
        height: '100%',
        videoId: options.videoId,
        playerVars: {
          playsinline: 1, // play in the page on iPhone, not full screen
          rel: 0,
          start: Math.floor(options.startSeconds),
          origin: window.location.origin,
        },
        events: {
          onReady: () =>
            resolve({
              play: (videoId) => player.loadVideoById(videoId),
              seconds: () => {
                try {
                  return player.getCurrentTime() || 0;
                } catch {
                  return 0;
                }
              },
              destroy: () => {
                try {
                  player.destroy();
                } catch {
                  // The frame may already be gone.
                }
              },
            }),
          onStateChange: (event) => options.onState(event.data),
          onError: (event) => options.onError(event.data),
        },
      });
    });
  },
};

// ---------------------------------------------------------------- swapping it, for the tests

let factory: PlayerFactory = youtubePlayerFactory;
export const getPlayerFactory = (): PlayerFactory => factory;
/** Tests use this to put in a fake, and call it with no argument to put the real one back. */
export function setPlayerFactory(next?: PlayerFactory): void {
  factory = next ?? youtubePlayerFactory;
}
