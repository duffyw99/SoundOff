import { createHash } from 'node:crypto';
import {
  SUBMISSION_ID_FORMAT,
  seededOrder,
  cleanArtist,
  cleanComment,
  normalizeArtist,
  normalizeForMatch,
  phaseAt,
  type ScoredSong,
  type BallotSong,
  type MySubmissionsResponse,
  type PlaylistResponse,
  type PreviewResponse,
  type RoundSongsResponse,
  type SubmissionView,
  type SubmissionWarning,
  type SubmitResponse,
  type TrackInfo,
} from '@soundoff/shared';
import { requireMember, type Reader } from './access';
import type { Ctx } from './context';
import type { ClaimDoc, EntryDoc, LeagueDoc, MemberDoc, RoundDoc, SubmissionDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';
import { parseIndex } from './rounds';
import { MusicUnavailableError } from '../music/provider';
import { visibleSongs } from './visibility';
import type { Db } from '../db/db';

type Tx = Parameters<Parameters<Db['transact']>[0]>[0];

// ----------------------------------------------------------------------------- claims

type ClaimKind = 'track' | 'title' | 'artist';
type ClaimKeys = Partial<Record<ClaimKind, string>>;

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

/** The claim documents a song holds. Titles and artists with nothing left to compare hold none. */
function claimKeys(song: Pick<SubmissionDoc, 'trackId' | 'title' | 'artist'>): ClaimKeys {
  const title = normalizeForMatch(song.title);
  const artist = normalizeArtist(song.artist);
  return {
    track: `t-${song.trackId}`,
    ...(title === '' ? {} : { title: `n-${digest(title)}` }),
    ...(artist === '' ? {} : { artist: `a-${digest(artist)}` }),
  };
}

/**
 * The claim documents touched by one change, held in memory so the checks and the edits happen
 * on one consistent picture. `load` does every read; `flush` does every write.
 */
class ClaimBook {
  private readonly docs = new Map<string, ClaimDoc>();

  constructor(
    private readonly leagueId: string,
    private readonly index: number,
  ) {}

  async load(reader: Reader, ...keySets: ClaimKeys[]): Promise<void> {
    const keys = new Set(keySets.flatMap((k) => Object.values(k)));
    for (const key of keys) {
      const doc = await reader.get<ClaimDoc>(paths.claim(this.leagueId, this.index, key));
      this.docs.set(key, { holders: doc ? [...doc.holders] : [] });
    }
  }

  holders(key: string | undefined): ClaimDoc['holders'] {
    return key === undefined ? [] : (this.docs.get(key)?.holders ?? []);
  }

  release(song: SubmissionDoc): void {
    for (const key of Object.values(claimKeys(song))) {
      const doc = this.docs.get(key);
      if (doc) doc.holders = doc.holders.filter((h) => h.submissionId !== song.id);
    }
  }

  add(song: SubmissionDoc): void {
    for (const key of Object.values(claimKeys(song))) {
      this.docs.get(key)?.holders.push({ submissionId: song.id, userId: song.userId });
    }
  }

  flush(tx: Tx): void {
    for (const [key, doc] of this.docs) {
      const path = paths.claim(this.leagueId, this.index, key);
      if (doc.holders.length === 0) tx.delete(path);
      else tx.set(path, doc);
    }
  }
}

// ----------------------------------------------------------------------------- open round

interface OpenRound {
  league: LeagueDoc;
  round: RoundDoc;
  index: number;
}

/**
 * Checks that the caller is in the league and the round is accepting songs. Used before the
 * (slow) song lookup, and again inside the transaction that saves the result.
 */
async function loadOpenRound(
  ctx: Ctx,
  reader: Reader,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<OpenRound> {
  await requireMember(reader, leagueId, userId);
  const league = await reader.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  const index = parseIndex(indexParam);
  if (!league.launch) throw new DomainError('not-found', 'Round not found.');
  const round = await reader.get<RoundDoc>(paths.round(leagueId, index));
  if (!round) throw new DomainError('not-found', 'Round not found.');
  const phase = phaseAt(round, ctx.now());
  if (phase === 'scheduled') {
    throw new DomainError('conflict', 'Songs cannot be submitted yet. This round has not opened.');
  }
  if (phase !== 'submission') {
    throw new DomainError('conflict', 'Submissions for this round are closed.');
  }
  return { league, round, index };
}

// ----------------------------------------------------------------------------- helpers

const TRACK_WARNING_MESSAGES: Record<TrackInfo['warnings'][number], string> = {
  'region-restricted': 'This song may not play in every country.',
  'age-restricted':
    'This video is age-restricted, so some people may have to sign in to YouTube to hear it.',
  unlisted: 'This video is unlisted. It will play, but check that it is the one you meant.',
  'duration-unknown': 'We could not check how long this song is.',
};

function toView(song: SubmissionDoc): SubmissionView {
  // Listed field by field so that a field added to the stored document is never returned by accident.
  return {
    id: song.id,
    trackId: song.trackId,
    url: song.url,
    title: song.title,
    artist: song.artist,
    channelTitle: song.channelTitle,
    durationSeconds: song.durationSeconds,
    thumbnailUrl: song.thumbnailUrl,
    comment: song.comment,
    createdAt: song.createdAt,
    updatedAt: song.updatedAt,
  };
}

function cleanOrThrow(result: ReturnType<typeof cleanComment>): string | null {
  if (!result.ok) throw new DomainError('invalid', result.message);
  return result.value;
}

function toSubmissionId(value: string): string {
  if (!SUBMISSION_ID_FORMAT.test(value)) throw new DomainError('not-found', 'Song not found.');
  return value;
}

/** Looks the song up, turning "cannot ask" into a 503 and "cannot use" into a 400 with the reason. */
async function lookUp(ctx: Ctx, league: LeagueDoc, link: unknown): Promise<TrackInfo> {
  if (typeof link !== 'string') throw new DomainError('invalid', 'Paste a YouTube link.');
  try {
    const result = await ctx.music.lookup(link, {
      maxDurationSeconds: league.settings.maxSongSeconds,
      regions: league.settings.memberRegions,
    });
    if (!result.ok) throw new DomainError('invalid', result.message);
    return result.track;
  } catch (error) {
    if (error instanceof MusicUnavailableError) {
      throw new DomainError('unavailable', error.message);
    }
    throw error;
  }
}

/**
 * Checks a song against the rest of the round and records it. The caller has already removed the
 * song being replaced (if any) from the book. Returns the soft warnings.
 */
function checkAndClaim(
  book: ClaimBook,
  league: LeagueDoc,
  song: SubmissionDoc,
  trackWarnings: TrackInfo['warnings'],
): SubmissionWarning[] {
  const keys = claimKeys(song);

  // Hard block: the same video, once per round (FR-5.4).
  const sameTrack = book.holders(keys.track);
  if (sameTrack.length > 0) {
    throw new DomainError(
      'conflict',
      sameTrack.some((h) => h.userId === song.userId)
        ? 'You have already submitted that song in this round.'
        : 'Someone has already submitted that song in this round. Pick another.',
    );
  }

  const warnings: SubmissionWarning[] = trackWarnings.map((code) => ({
    code,
    message: TRACK_WARNING_MESSAGES[code],
  }));

  const sameTitle = book.holders(keys.title);
  if (sameTitle.length > 0) {
    warnings.push({
      code: 'same-title',
      message: sameTitle.some((h) => h.userId !== song.userId)
        ? 'Another song in this round has the same title.'
        : 'You have already picked a song with the same title.',
    });
  }

  const mode = league.settings.duplicateArtist;
  const sameArtist = mode === 'off' ? [] : book.holders(keys.artist);
  if (sameArtist.length > 0) {
    const mine = sameArtist.every((h) => h.userId === song.userId);
    if (mode === 'block') {
      throw new DomainError(
        'conflict',
        mine
          ? 'You have already picked a song by that artist, and this league does not allow repeats.'
          : 'Another song in this round is by that artist, and this league does not allow repeats.',
      );
    }
    warnings.push({
      code: 'same-artist',
      message: mine
        ? 'You have already picked a song by this artist.'
        : 'Another song in this round is by the same artist.',
    });
  }

  book.add(song);
  return warnings;
}

function newSong(
  ctx: Ctx,
  userId: string,
  track: TrackInfo,
  artist: string | null,
  comment: string | null,
  previous?: SubmissionDoc,
): SubmissionDoc {
  const now = ctx.now().toISOString();
  return {
    id: previous?.id ?? `s_${ctx.token(12)}`,
    userId,
    provider: track.provider,
    trackId: track.trackId,
    url: track.url,
    title: track.title,
    artist: artist ?? track.artist,
    channelTitle: track.channelTitle,
    durationSeconds: track.durationSeconds,
    thumbnailUrl: track.thumbnailUrl,
    comment,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

// ----------------------------------------------------------------------------- operations

/**
 * Submits a song (FR-5.1). The caller must be a member and the round must be in its submission
 * phase. Who may do this is checked before the request body is.
 */
export async function submitSong(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  body: Record<string, unknown>,
): Promise<SubmitResponse> {
  const open = await loadOpenRound(ctx, ctx.db, userId, leagueId, indexParam);
  const comment = cleanOrThrow(cleanComment(body.comment));
  const artist = cleanOrThrow(cleanArtist(body.artist));
  // Fail early on a full set of songs, before spending a lookup on it.
  const existing = await ctx.db.get<EntryDoc>(paths.entry(leagueId, open.index, userId));
  assertRoom(open.league, existing);
  const track = await lookUp(ctx, open.league, body.link);

  return ctx.db.transact(async (tx) => {
    const { league, index } = await loadOpenRound(ctx, tx, userId, leagueId, indexParam);
    const entry = (await tx.get<EntryDoc>(paths.entry(leagueId, index, userId))) ?? {
      submissions: [],
    };
    assertRoom(league, entry);
    const song = newSong(ctx, userId, track, artist, comment);
    const book = new ClaimBook(leagueId, index);
    await book.load(tx, claimKeys(song));

    const warnings = checkAndClaim(book, league, song, track.warnings);
    tx.set(paths.entry(leagueId, index, userId), {
      submissions: [...entry.submissions, song],
    });
    book.flush(tx);
    return { submission: toView(song), warnings };
  });
}

/**
 * Checks a pasted link the way submitting would, and saves nothing, so the player can see the song
 * and any warnings before they commit. `replacing` is the ID of one of the caller's own songs that
 * the new one would replace; without it the caller must have room for another song.
 */
export async function previewSong(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  body: Record<string, unknown>,
): Promise<PreviewResponse> {
  const { league, index } = await loadOpenRound(ctx, ctx.db, userId, leagueId, indexParam);
  const entry = await ctx.db.get<EntryDoc>(paths.entry(leagueId, index, userId));

  let old: SubmissionDoc | undefined;
  if (body.replacing === undefined || body.replacing === null) {
    assertRoom(league, entry);
  } else {
    const id = toSubmissionId(typeof body.replacing === 'string' ? body.replacing : '');
    old = entry?.submissions.find((s) => s.id === id);
    if (!old) throw songNotFound();
  }

  const track = await lookUp(ctx, league, body.link);
  const song = newSong(ctx, userId, track, null, null, old);
  const book = new ClaimBook(leagueId, index);
  await book.load(ctx.db, claimKeys(song), ...(old ? [claimKeys(old)] : []));
  if (old) book.release(old);
  // The same checks as saving, on a picture that is never written back.
  const warnings = checkAndClaim(book, league, song, track.warnings);
  return {
    track: {
      trackId: track.trackId,
      url: track.url,
      title: track.title,
      artist: track.artist,
      channelTitle: track.channelTitle,
      durationSeconds: track.durationSeconds,
      thumbnailUrl: track.thumbnailUrl,
    },
    warnings,
  };
}

function assertRoom(league: LeagueDoc, entry: EntryDoc | undefined): void {
  const limit = league.settings.songsPerPlayer;
  if ((entry?.submissions.length ?? 0) >= limit) {
    throw new DomainError(
      'conflict',
      limit === 1
        ? 'You have already submitted your song for this round. Swap it instead.'
        : `You have already submitted ${limit} songs for this round. Swap one instead.`,
    );
  }
}

/**
 * Replaces one of the caller's songs with another (FR-5.7), keeping its place. A comment that is
 * not in the request is kept; the artist comes from the new song unless one is given.
 */
export async function swapSong(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  submissionId: string,
  body: Record<string, unknown>,
): Promise<SubmitResponse> {
  const open = await loadOpenRound(ctx, ctx.db, userId, leagueId, indexParam);
  const id = toSubmissionId(submissionId);
  const comment = 'comment' in body ? cleanOrThrow(cleanComment(body.comment)) : undefined;
  const artist = cleanOrThrow(cleanArtist(body.artist));
  const entry = await ctx.db.get<EntryDoc>(paths.entry(leagueId, open.index, userId));
  if (!entry?.submissions.some((s) => s.id === id)) throw songNotFound();
  const track = await lookUp(ctx, open.league, body.link);

  return ctx.db.transact(async (tx) => {
    const { league, index } = await loadOpenRound(ctx, tx, userId, leagueId, indexParam);
    const current = await tx.get<EntryDoc>(paths.entry(leagueId, index, userId));
    const position = current?.submissions.findIndex((s) => s.id === id) ?? -1;
    const old = current?.submissions[position];
    if (!current || !old) throw songNotFound();

    const next = newSong(
      ctx,
      userId,
      track,
      artist,
      comment === undefined ? old.comment : comment,
      old,
    );
    const book = new ClaimBook(leagueId, index);
    await book.load(tx, claimKeys(old), claimKeys(next));
    book.release(old);

    const warnings = checkAndClaim(book, league, next, track.warnings);
    const submissions = [...current.submissions];
    submissions[position] = next;
    tx.set(paths.entry(leagueId, index, userId), { submissions });
    book.flush(tx);
    return { submission: toView(next), warnings };
  });
}

/** Changes the comment and/or artist of one of the caller's songs, up to the submission deadline. */
export async function editSong(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
  submissionId: string,
  body: Record<string, unknown>,
): Promise<SubmitResponse> {
  const open = await loadOpenRound(ctx, ctx.db, userId, leagueId, indexParam);
  const id = toSubmissionId(submissionId);
  if (!('comment' in body) && !('artist' in body)) {
    throw new DomainError('invalid', 'Send a comment or an artist to change.');
  }
  const comment = 'comment' in body ? cleanOrThrow(cleanComment(body.comment)) : undefined;
  // Unlike when submitting, an artist that is sent must have a value.
  if ('artist' in body && (body.artist === null || body.artist === undefined)) {
    throw new DomainError('invalid', 'The artist cannot be blank.');
  }
  const artist = 'artist' in body ? cleanOrThrow(cleanArtist(body.artist)) : undefined;
  const entry = await ctx.db.get<EntryDoc>(paths.entry(leagueId, open.index, userId));
  if (!entry?.submissions.some((s) => s.id === id)) throw songNotFound();

  return ctx.db.transact(async (tx) => {
    const { league, index } = await loadOpenRound(ctx, tx, userId, leagueId, indexParam);
    const current = await tx.get<EntryDoc>(paths.entry(leagueId, index, userId));
    const position = current?.submissions.findIndex((s) => s.id === id) ?? -1;
    const old = current?.submissions[position];
    if (!current || !old) throw songNotFound();

    const next: SubmissionDoc = {
      ...old,
      comment: comment === undefined ? old.comment : comment,
      artist: artist ?? old.artist,
      updatedAt: ctx.now().toISOString(),
    };
    const artistChanged = normalizeArtist(next.artist) !== normalizeArtist(old.artist);
    let warnings: SubmissionWarning[] = [];
    const submissions = [...current.submissions];
    submissions[position] = next;

    if (artistChanged) {
      const book = new ClaimBook(leagueId, index);
      await book.load(tx, claimKeys(old), claimKeys(next));
      book.release(old);
      // Only the artist is being checked, so the video and title are not reported again.
      warnings = checkAndClaim(book, league, next, []).filter((w) => w.code === 'same-artist');
      tx.set(paths.entry(leagueId, index, userId), { submissions });
      book.flush(tx);
    } else {
      tx.set(paths.entry(leagueId, index, userId), { submissions });
    }
    return { submission: toView(next), warnings };
  });
}

const songNotFound = () => new DomainError('not-found', 'Song not found.');

async function loadRound(ctx: Ctx, userId: string, leagueId: string, indexParam: string) {
  await requireMember(ctx.db, leagueId, userId);
  const league = await ctx.db.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  const index = parseIndex(indexParam);
  const round = league.launch
    ? await ctx.db.get<RoundDoc>(paths.round(leagueId, index))
    : undefined;
  if (!round) throw new DomainError('not-found', 'Round not found.');
  return { league, index, round };
}

/** Every player's songs for a round. The one place that lists a round's entries. */
async function readEntries(ctx: Ctx, leagueId: string, index: number): Promise<EntryDoc[]> {
  return (await ctx.db.list<EntryDoc>(paths.entries(leagueId, index))).map((e) => e.data);
}

/**
 * The round's playlist order (FR-6.8). The first time it is needed it is made with a seeded
 * shuffle and stored on the round inside a transaction, so two people asking at once store one
 * order and everyone gets that one. It is never changed afterwards. The songs cannot change once
 * voting has opened, so the order always covers them.
 */
async function playlistOrderFor(
  ctx: Ctx,
  leagueId: string,
  index: number,
  round: RoundDoc,
  entries: readonly EntryDoc[],
): Promise<string[]> {
  if (round.playlistOrder) return round.playlistOrder;
  const ids = entries.flatMap((e) => e.submissions.map((s) => s.id));
  if (ids.length === 0) return [];
  const candidate = seededOrder(ids, `${leagueId}:${index}`);
  return ctx.db.transact(async (tx) => {
    const current = await tx.get<RoundDoc>(paths.round(leagueId, index));
    if (!current) throw new DomainError('not-found', 'Round not found.');
    if (current.playlistOrder) return current.playlistOrder;
    tx.set(paths.round(leagueId, index), { ...current, playlistOrder: candidate });
    return candidate;
  });
}

/**
 * The songs of a round that the caller may see, which depends on the round's phase (see
 * `visibleSongs`). From voting on they come in the round's one playlist order.
 */
export async function listRoundSongs(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<RoundSongsResponse> {
  const { league, index, round } = await loadRound(ctx, userId, leagueId, indexParam);
  const phase = phaseAt(round, ctx.now());
  const entries = await readEntries(ctx, leagueId, index);
  const names = new Map<string, string>();
  if (phase === 'revealed') {
    for (const m of await ctx.db.list<MemberDoc>(paths.members(leagueId))) {
      names.set(m.id, m.data.displayName);
    }
  }
  const playlistOrder =
    phase === 'voting' || phase === 'revealed'
      ? await playlistOrderFor(ctx, leagueId, index, round, entries)
      : undefined;
  const songs = visibleSongs({
    phase,
    requesterId: userId,
    commentVisibility: league.settings.commentVisibility,
    entries,
    names,
    playlistOrder,
  });
  return { phase, songs };
}

/**
 * The playlist to listen to (FR-6.1): the round's songs in the one stored order, with nothing
 * that says who submitted what. It exists from the moment voting opens.
 */
export async function getPlaylist(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<PlaylistResponse> {
  const { phase, songs } = await listRoundSongs(ctx, userId, leagueId, indexParam);
  if (phase === 'scheduled' || phase === 'submission') {
    throw new DomainError('conflict', 'The playlist opens when voting does.');
  }
  return {
    phase,
    tracks: songs.map((s) => ({
      id: s.id,
      trackId: s.trackId,
      url: s.url,
      title: s.title,
      artist: s.artist,
      durationSeconds: s.durationSeconds,
      thumbnailUrl: s.thumbnailUrl,
      mine: s.mine,
    })),
  };
}

/**
 * How many songs each person submitted in a round, by user ID. For the server's own bookkeeping
 * (who is expected to vote, who is absent). It must never be sent to anyone while the round's
 * songs are anonymous: it names submitters.
 */
export async function submitterCounts(
  ctx: Ctx,
  leagueId: string,
  index: number,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const entry of await readEntries(ctx, leagueId, index)) {
    for (const song of entry.submissions) {
      counts.set(song.userId, (counts.get(song.userId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Every song of a revealed round with its submitter and the time it was submitted, which is all
 * the scoring needs (FR-8.5, FR-9.6). It names submitters, so it refuses before the reveal: only
 * `domain/results.ts` may call it.
 */
export async function scoringSongs(
  ctx: Ctx,
  leagueId: string,
  index: number,
): Promise<ScoredSong[]> {
  const round = await ctx.db.get<RoundDoc>(paths.round(leagueId, index));
  if (!round || phaseAt(round, ctx.now()) !== 'revealed') {
    throw new DomainError('conflict', 'The results are not out yet.');
  }
  const entries = await readEntries(ctx, leagueId, index);
  return entries.flatMap((e) =>
    e.submissions.map((s) => ({ id: s.id, userId: s.userId, submittedAt: s.createdAt })),
  );
}

/**
 * Which songs a ballot may score: every song in the round, and whether it is the caller's. This is
 * all the ballot code learns about stored songs, which is IDs and ownership and nothing else.
 */
export async function ballotSongs(
  ctx: Ctx,
  leagueId: string,
  index: number,
  userId: string,
): Promise<BallotSong[]> {
  const entries = await readEntries(ctx, leagueId, index);
  return entries.flatMap((e) =>
    e.submissions.map((s) => ({ id: s.id, mine: s.userId === userId })),
  );
}

/** The caller's own songs for a round, in any phase, in the shape the submission screen uses. */
export async function listMySubmissions(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: string,
): Promise<MySubmissionsResponse> {
  const { league, index } = await loadRound(ctx, userId, leagueId, indexParam);
  const { songs } = await listRoundSongs(ctx, userId, leagueId, indexParam);
  // The filter decides which songs are the caller's; their own stored copies add the timestamps.
  const ownIds = new Set(songs.filter((s) => s.mine).map((s) => s.id));
  const entry = await ctx.db.get<EntryDoc>(paths.entry(leagueId, index, userId));
  return {
    limit: league.settings.songsPerPlayer,
    submissions: (entry?.submissions ?? []).filter((s) => ownIds.has(s.id)).map(toView),
  };
}

/** Removes every song and duplicate-check record of one round. Used when a league is deleted. */
export async function deleteRoundSongs(ctx: Ctx, leagueId: string, index: number): Promise<void> {
  for (const { id: key } of await ctx.db.list(paths.claims(leagueId, index))) {
    await ctx.db.delete(paths.claim(leagueId, index, key));
  }
  for (const { id: owner } of await ctx.db.list(paths.entries(leagueId, index))) {
    await ctx.db.delete(paths.entry(leagueId, index, owner));
  }
}
