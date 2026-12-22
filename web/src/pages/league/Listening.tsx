import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PlaylistTrack } from '@soundoff/shared';
import { api } from '../../api';
import { Button, Loading, Notice, Tag } from '../../components/ui';
import { formatDuration } from '../../format';
import { useAsync } from '../../hooks';
import { STATE_ENDED, getPlayerFactory, type PlayerHandle } from '../../player/player';
import { readRemembered, writeRemembered } from '../../player/remember';

/** What YouTube's error codes mean for the people listening. */
function why(code: number): string {
  switch (code) {
    case 100:
      return 'This video has been removed or made private.';
    case 101:
    case 150:
      return 'The owner of this video does not allow it to play outside YouTube.';
    case 2:
      return 'This video link is not valid.';
    case 5:
      return 'This video could not be played in your browser.';
    default:
      return 'This video could not be played.';
  }
}

const watchUrl = (track: PlaylistTrack) => track.url;

function OpenOnYouTube({ track }: { track: PlaylistTrack }) {
  return (
    <a href={watchUrl(track)} target="_blank" rel="noopener noreferrer">
      Open on YouTube <span className="sr-only">(opens in a new tab): {track.title}</span>
    </a>
  );
}

/**
 * The playlist for a round that is in voting or later: the YouTube player, always visible, and
 * under it the tracklist with only the title, artist and length (FR-6.2). Everyone sees the one
 * order the server fixed when voting opened, and no names.
 */
export function Listening({ leagueId, roundIndex }: { leagueId: string; roundIndex: number }) {
  const playlist = useAsync(() => api.playlist(leagueId, roundIndex), `${leagueId}:${roundIndex}`);
  if (playlist.loading && !playlist.data) return <Loading label="Loading the playlist…" />;
  if (!playlist.data) {
    return (
      <div className="stack">
        <Notice kind="error">{playlist.error?.message ?? 'Could not load the playlist.'}</Notice>
        <Button onClick={() => void playlist.reload()}>Try again</Button>
      </div>
    );
  }
  if (playlist.data.tracks.length === 0)
    return <p>There are no songs to listen to in this round.</p>;
  return <Deck leagueId={leagueId} roundIndex={roundIndex} tracks={playlist.data.tracks} />;
}

/** What the voting screen adds around the player and the list. */
export interface DeckExtras {
  /** Shown under the player controls, pinned with the player. */
  dock?: ReactNode;
  /** Shown under a song's row in the list. */
  row?: (track: PlaylistTrack) => ReactNode;
  /** Shown after the list. */
  after?: ReactNode;
}

interface Skipped {
  trackId: string;
  code: number;
}

export function Deck({
  leagueId,
  roundIndex,
  tracks,
  extras = {},
}: {
  leagueId: string;
  roundIndex: number;
  tracks: PlaylistTrack[];
  extras?: DeckExtras;
}) {
  // Where this person was, if they have been here this session.
  const [start] = useState(() => {
    const saved = readRemembered(leagueId, roundIndex);
    const index = saved ? tracks.findIndex((t) => t.trackId === saved.trackId) : -1;
    return index >= 0 ? { index, seconds: saved?.seconds ?? 0 } : { index: 0, seconds: 0 };
  });
  const [current, setCurrent] = useState(start.index);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [lastFailed, setLastFailed] = useState<Skipped | null>(null);

  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<PlayerHandle | null>(null);
  const currentRef = useRef(start.index);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  const remember = useCallback(() => {
    const track = tracksRef.current[currentRef.current];
    if (track) {
      writeRemembered(leagueId, roundIndex, {
        trackId: track.trackId,
        seconds: handle.current?.seconds() ?? 0,
      });
    }
  }, [leagueId, roundIndex]);

  const go = useCallback(
    (index: number) => {
      const track = tracksRef.current[index];
      if (!track) return;
      currentRef.current = index;
      setCurrent(index);
      setLastFailed(null);
      handle.current?.play(track.trackId);
      writeRemembered(leagueId, roundIndex, { trackId: track.trackId, seconds: 0 });
    },
    [leagueId, roundIndex],
  );

  // Make the player once. It lives as long as this screen does.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let gone = false;
    const holder = document.createElement('div');
    element.appendChild(holder);
    const first = tracksRef.current[start.index] as PlaylistTrack;

    getPlayerFactory()
      .create(holder, {
        videoId: first.trackId,
        startSeconds: start.seconds,
        onState: (state) => {
          if (state === STATE_ENDED && currentRef.current < tracksRef.current.length - 1) {
            go(currentRef.current + 1);
          }
        },
        onError: (code) => {
          const failed = tracksRef.current[currentRef.current];
          if (!failed) return;
          const entry = { trackId: failed.trackId, code };
          setSkipped((all) =>
            all.some((s) => s.trackId === failed.trackId) ? all : [...all, entry],
          );
          // On to the next song, unless this was the last one. Moving on clears the old notice,
          // so the new one is set after.
          if (currentRef.current < tracksRef.current.length - 1) go(currentRef.current + 1);
          setLastFailed(entry);
        },
      })
      .then((player) => {
        if (gone) player.destroy();
        else {
          handle.current = player;
          setStatus('ready');
        }
      })
      .catch(() => {
        if (!gone) setStatus('unavailable');
      });

    const timer = window.setInterval(remember, 5000);
    window.addEventListener('pagehide', remember);
    return () => {
      gone = true;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', remember);
      remember();
      handle.current?.destroy();
      handle.current = null;
      holder.remove();
    };
    // The player is made once: later changes go through `go`.
  }, [go, remember, start.index, start.seconds]);

  const track = tracks[current] as PlaylistTrack;
  const failedIds = new Map(skipped.map((s) => [s.trackId, s.code]));
  const failedTrack = lastFailed ? tracks.find((t) => t.trackId === lastFailed.trackId) : undefined;
  const atEnd = current === tracks.length - 1;

  return (
    <section className="listen" aria-labelledby="listen-heading">
      <h2 id="listen-heading">Listen</h2>
      {/* With no player there is nothing to show, so no empty black box is left behind. */}
      {status !== 'unavailable' && <div className="player-frame" ref={host} />}
      {status === 'loading' && <Loading label="Loading the player…" />}
      <div className="player-dock">
        <p className="player-now" aria-live="polite">
          <span className="sr-only">Now playing: </span>
          {track.title} · {track.artist}
        </p>
        <div className="player-controls">
          <Button onClick={() => go(current - 1)} disabled={current === 0}>
            Previous <span className="sr-only">song</span>
          </Button>
          <Button onClick={() => go(current + 1)} disabled={atEnd}>
            Next <span className="sr-only">song</span>
          </Button>
          <span className="row-meta">
            Song {current + 1} of {tracks.length}
          </span>
        </div>
        {extras.dock}
      </div>

      {status === 'unavailable' && (
        <Notice kind="error">
          The player could not be loaded. You can still open each song on YouTube from the list
          below.
        </Notice>
      )}
      {lastFailed && failedTrack && (
        <Notice kind="error">
          “{failedTrack.title}” could not be played. {why(lastFailed.code)}{' '}
          {failedTrack.id !== track.id ? 'Skipped to the next song. ' : ''}
          <OpenOnYouTube track={failedTrack} />
        </Notice>
      )}

      <ol className="tracklist" aria-label="Songs in playing order">
        {tracks.map((t, i) => (
          <li className="track" key={t.id}>
            <button
              type="button"
              className="track-pick"
              aria-current={i === current ? 'true' : undefined}
              onClick={() => go(i)}
            >
              <span className="track-title">
                {i + 1}. {t.title}
              </span>
              <span className="row-meta">
                {t.artist}
                {t.durationSeconds !== null && ` · ${formatDuration(t.durationSeconds)}`}
                {t.mine && ' '}
                {t.mine && <Tag>Your pick</Tag>}
              </span>
            </button>
            {(failedIds.has(t.trackId) || status === 'unavailable') && (
              <p className="track-failed">
                {failedIds.has(t.trackId) ? 'Could not play. ' : ''}
                <OpenOnYouTube track={t} />
              </p>
            )}
            {extras.row?.(t)}
          </li>
        ))}
      </ol>
      {extras.after}
    </section>
  );
}
