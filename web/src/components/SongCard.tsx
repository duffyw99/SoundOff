import type { ReactNode, Ref } from 'react';
import { formatDuration } from '../format';

export interface SongCardData {
  title: string;
  artist: string;
  channelTitle: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  url: string;
  comment?: string | null;
}

/** A song as the player sees it while choosing or after saving. Never shows who else picked what. */
export function SongCard({
  song,
  heading,
  children,
  cardRef,
  label,
}: {
  song: SongCardData;
  /** Which heading level the title uses, so the page outline stays in order. */
  heading?: 'h3' | 'h4';
  children?: ReactNode;
  cardRef?: Ref<HTMLDivElement>;
  label?: string;
}) {
  const Title = heading ?? 'h3';
  return (
    <div className="song" ref={cardRef} tabIndex={-1} aria-label={label}>
      {/* The picture is decoration: the title next to it says everything it does. */}
      <img
        className="song-art"
        src={song.thumbnailUrl}
        alt=""
        width={160}
        height={90}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <div className="song-body">
        <Title className="song-title">{song.title}</Title>
        <p className="row-meta">
          {song.artist}
          {song.channelTitle && song.channelTitle !== song.artist && ` · ${song.channelTitle}`}
          {song.durationSeconds !== null && ` · ${formatDuration(song.durationSeconds)}`}
        </p>
        {song.comment && <p className="song-comment">“{song.comment}”</p>}
        <p className="row-meta">
          <a href={song.url} target="_blank" rel="noopener noreferrer">
            Open on YouTube<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
        {children}
      </div>
    </div>
  );
}
