import { createHash } from 'node:crypto';
import type { CommentVisibility, RoundPhase, SongView } from '@soundoff/shared';
import type { EntryDoc, SubmissionDoc } from './docs';

/**
 * THE visibility filter (rule 1 in CLAUDE.md, NFR-1). Every read of a round's songs goes through
 * `visibleSongs`, and nothing else in the server may turn stored submissions into something that
 * is sent to a person. `visibility.guard.test.ts` fails if another file reads them.
 *
 * What a requester may see, by the round's phase (the same for owners and admins):
 *  - scheduled, submission: only their own songs.
 *  - voting: every song, with no submitter. Other players' comments only if the league shows
 *    comments anonymously. Their own songs are marked `mine`.
 *  - revealed: every song, with its submitter and comment.
 *
 * The result is built field by field, so a field added to a stored document is never sent by
 * accident, and the submitter's ID is only ever written in the revealed branch.
 */
export interface VisibilityInput {
  phase: RoundPhase;
  requesterId: string;
  commentVisibility: CommentVisibility;
  entries: readonly EntryDoc[];
  /** Display names by user ID. Only read once the round is revealed. */
  names: ReadonlyMap<string, string>;
  /**
   * The round's stored playlist order, song IDs (FR-6.8). When given, voting and revealed rounds
   * list songs in it, the same for everyone; otherwise each viewer gets their own stable shuffle.
   */
  playlistOrder?: readonly string[] | undefined;
}

const FORMER_MEMBER = 'Former member';

function build(song: SubmissionDoc, mine: boolean, comment: string | null): SongView {
  return {
    id: song.id,
    trackId: song.trackId,
    url: song.url,
    title: song.title,
    artist: song.artist,
    channelTitle: song.channelTitle,
    durationSeconds: song.durationSeconds,
    thumbnailUrl: song.thumbnailUrl,
    comment,
    mine,
  };
}

export function visibleSongs(input: VisibilityInput): SongView[] {
  const { phase, requesterId, commentVisibility, entries, names, playlistOrder } = input;
  const all = entries.flatMap((e) => e.submissions);
  const views: SongView[] = [];

  for (const song of all) {
    const mine = song.userId === requesterId;
    switch (phase) {
      case 'scheduled':
      case 'submission':
        if (mine) views.push(build(song, true, song.comment));
        break;
      case 'voting':
        views.push(
          build(song, mine, mine || commentVisibility === 'anonymous' ? song.comment : null),
        );
        break;
      case 'revealed':
        views.push({
          ...build(song, mine, song.comment),
          submitter: { id: song.userId, displayName: names.get(song.userId) ?? FORMER_MEMBER },
        });
        break;
    }
  }

  if (playlistOrder && (phase === 'voting' || phase === 'revealed')) {
    return inPlaylistOrder(views, playlistOrder, requesterId);
  }
  return shuffled(views, requesterId);
}

/** The stored order. A song missing from it (which should not happen) goes last, in the viewer's shuffle. */
function inPlaylistOrder(
  views: SongView[],
  order: readonly string[],
  requesterId: string,
): SongView[] {
  const position = new Map(order.map((id, i) => [id, i]));
  const known = views
    .filter((v) => position.has(v.id))
    .sort((a, b) => (position.get(a.id) as number) - (position.get(b.id) as number));
  return [
    ...known,
    ...shuffled(
      views.filter((v) => !position.has(v.id)),
      requesterId,
    ),
  ];
}

/**
 * The order each person sees: a shuffle that is different for every viewer but the same every time
 * that viewer asks, so a reload does not move things around. The stored order follows the
 * submitter's ID and who was quicker, so neither may show through. Each song's rank is a hash of
 * the viewer and the song's random ID, which tells nothing about who submitted it or when.
 */
function shuffled(views: SongView[], requesterId: string): SongView[] {
  const rank = (song: SongView) =>
    createHash('sha256').update(`${requesterId}:${song.id}`).digest('hex');
  return views
    .map((song) => ({ song, key: rank(song) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ song }) => song);
}
