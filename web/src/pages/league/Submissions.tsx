import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ARTIST_MAX_LENGTH, COMMENT_MAX_LENGTH, cleanArtist, cleanComment } from '@soundoff/shared';
import type { PreviewResponse, SubmissionView, SubmissionWarning } from '@soundoff/shared';
import { api } from '../../api';
import { SongCard } from '../../components/SongCard';
import { Button, Field, Loading, Notice } from '../../components/ui';
import { useAsync } from '../../hooks';

/** What changed on the last save, announced to screen readers and shown until the next change. */
interface Saved {
  message: string;
  warnings: SubmissionWarning[];
}

/**
 * The player's own songs for a round that is taking submissions: add one, swap one, or edit its
 * comment and artist, until the deadline. Nothing here ever shows anyone else's song.
 */
/** A repeated artist is the warning people most need to notice, so it is shown in red. */
const warningClass = (code: string) => (code === 'same-artist' ? 'warning-strong' : undefined);

export function Submissions({ leagueId, roundIndex }: { leagueId: string; roundIndex: number }) {
  const mine = useAsync(() => api.mySongs(leagueId, roundIndex), `${leagueId}:${roundIndex}`);
  const [mode, setMode] = useState<{ kind: 'swap' | 'edit'; id: string } | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const cards = useRef(new Map<string, HTMLDivElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const addHeading = useRef<HTMLHeadingElement>(null);

  // After a save, focus returns to the song that changed.
  useEffect(() => {
    if (focusId) {
      cards.current.get(focusId)?.focus();
      setFocusId(null);
    }
  }, [focusId, mine.data]);

  if (mine.loading && !mine.data) return <Loading label="Loading your songs…" />;
  if (!mine.data) {
    return (
      <div className="stack">
        <Notice kind="error">{mine.error?.message ?? 'Could not load your songs.'}</Notice>
        <Button onClick={() => void mine.reload()}>Try again</Button>
      </div>
    );
  }

  const { limit, submissions } = mine.data;
  const hasRoom = submissions.length < limit;

  async function done(
    response: { submission: SubmissionView; warnings: SubmissionWarning[] },
    message: string,
  ) {
    setSaved({ message, warnings: response.warnings });
    setMode(null);
    await mine.reload();
    setFocusId(response.submission.id);
  }

  return (
    <section className="group" aria-labelledby="your-songs">
      <h2 id="your-songs">{limit === 1 ? 'Your song' : 'Your songs'}</h2>
      <p className="row-meta">
        {submissions.length} of {limit} submitted. You can swap or edit until the deadline.
      </p>

      {saved && (
        <Notice kind="ok">
          {saved.message}
          {saved.warnings.length > 0 && (
            <ul className="plain-list">
              {saved.warnings.map((w) => (
                <li key={w.code} className={warningClass(w.code)}>
                  {w.message}
                </li>
              ))}
            </ul>
          )}
        </Notice>
      )}

      <div className="stack">
        {submissions.map((song) => (
          <div key={song.id} className="stack">
            <SongCard
              song={song}
              heading="h3"
              label={`Your song: ${song.title}`}
              cardRef={(el) => {
                if (el) cards.current.set(song.id, el);
                else cards.current.delete(song.id);
              }}
            >
              {mode?.id !== song.id && (
                <div className="actions">
                  <Button onClick={() => setMode({ kind: 'swap', id: song.id })}>
                    Swap song<span className="sr-only">: {song.title}</span>
                  </Button>
                  <Button onClick={() => setMode({ kind: 'edit', id: song.id })}>
                    Edit details<span className="sr-only">: {song.title}</span>
                  </Button>
                </div>
              )}
            </SongCard>
            {mode?.id === song.id && mode.kind === 'swap' && (
              <LinkFlow
                leagueId={leagueId}
                roundIndex={roundIndex}
                replacing={song}
                onDone={(r) => done(r, 'Song swapped.')}
                onCancel={() => {
                  setMode(null);
                  setFocusId(song.id);
                }}
              />
            )}
            {mode?.id === song.id && mode.kind === 'edit' && (
              <EditDetails
                leagueId={leagueId}
                roundIndex={roundIndex}
                song={song}
                onDone={(r) => done(r, 'Changes saved.')}
                onCancel={() => {
                  setMode(null);
                  setFocusId(song.id);
                }}
              />
            )}
          </div>
        ))}

        {hasRoom ? (
          <div className="panel stack">
            <h3 ref={addHeading} tabIndex={-1}>
              {submissions.length === 0 ? 'Pick your song' : 'Add another song'}
            </h3>
            <LinkFlow
              leagueId={leagueId}
              roundIndex={roundIndex}
              onDone={(r) => done(r, 'Song submitted.')}
            />
          </div>
        ) : (
          <p className="row-meta">
            You have submitted all {limit} {limit === 1 ? 'song' : 'songs'} for this round. Swap one
            if you change your mind.
          </p>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------ paste a link

type Step = { kind: 'link' } | { kind: 'preview'; preview: PreviewResponse };

function LinkFlow({
  leagueId,
  roundIndex,
  replacing,
  onDone,
  onCancel,
}: {
  leagueId: string;
  roundIndex: number;
  replacing?: SubmissionView;
  onDone: (response: {
    submission: SubmissionView;
    warnings: SubmissionWarning[];
  }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [link, setLink] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'link' });
  const [artist, setArtist] = useState('');
  const [comment, setComment] = useState(replacing?.comment ?? '');
  const [linkError, setLinkError] = useState('');
  const [artistError, setArtistError] = useState('');
  const [commentError, setCommentError] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const artistInput = useRef<HTMLInputElement>(null);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const [movedTo, setMovedTo] = useState<Step['kind']>('link');

  // When the step changes, focus goes to its start: the preview heading, or the link box.
  useEffect(() => {
    if (movedTo === 'preview') previewHeading.current?.focus();
  }, [movedTo]);

  async function check(event: FormEvent) {
    event.preventDefault();
    setFailure('');
    setLinkError('');
    if (link.trim() === '') {
      setLinkError('Paste a YouTube link.');
      linkInput.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const preview = await api.previewSong(leagueId, roundIndex, link.trim(), replacing?.id);
      setArtist(preview.track.artist);
      setStep({ kind: 'preview', preview });
      setMovedTo('preview');
    } catch (e) {
      const error = e as Error & { status?: number };
      // Problems with the link itself belong next to the box; anything else is a notice.
      if (error.status === 400 || error.status === 409) setLinkError(error.message);
      else setFailure(error.message);
      linkInput.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step.kind !== 'preview') return;
    setFailure('');
    const artistCheck = cleanArtist(artist);
    const commentCheck = cleanComment(comment);
    setArtistError(artistCheck.ok ? '' : artistCheck.message);
    setCommentError(commentCheck.ok ? '' : commentCheck.message);
    if (!artistCheck.ok) return artistInput.current?.focus();
    if (!commentCheck.ok) return commentInput.current?.focus();

    setBusy(true);
    try {
      const song = {
        link: link.trim(),
        artist: artistCheck.value ?? undefined,
        comment: commentCheck.value,
      };
      const response = replacing
        ? await api.swapSong(leagueId, roundIndex, replacing.id, song)
        : await api.submitSong(leagueId, roundIndex, song);
      setLink('');
      setComment('');
      setStep({ kind: 'link' });
      setMovedTo('link');
      await onDone(response);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (step.kind === 'preview') {
    const { track, warnings } = step.preview;
    return (
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <h3 ref={previewHeading} tabIndex={-1} className="step-heading">
          {replacing ? 'Swap to this song?' : 'Is this your song?'}
        </h3>
        {failure && <Notice kind="error">{failure}</Notice>}
        <SongCard song={{ ...track, artist: artist.trim() || track.artist }} heading="h4" />
        {warnings.length > 0 && (
          <Notice>
            <strong>Worth knowing:</strong>
            <ul className="plain-list">
              {warnings.map((w) => (
                <li key={w.code} className={warningClass(w.code)}>
                  {w.message}
                </li>
              ))}
            </ul>
            You can still go ahead.
          </Notice>
        )}
        <Field
          label="Artist"
          hint="Used to spot repeats. Change it if the channel name is not the artist."
          error={artistError}
        >
          {(props) => (
            <input
              {...props}
              ref={artistInput}
              type="text"
              value={artist}
              maxLength={ARTIST_MAX_LENGTH + 20}
              onChange={(e) => setArtist(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Comment"
          hint={`Optional. Up to ${COMMENT_MAX_LENGTH} characters.`}
          error={commentError}
        >
          {(props) => (
            <textarea
              {...props}
              ref={commentInput}
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          )}
        </Field>
        <div className="actions">
          <Button type="submit" kind="primary" busy={busy}>
            {replacing ? 'Swap to this song' : 'Submit song'}
          </Button>
          <Button
            onClick={() => {
              setStep({ kind: 'link' });
              setMovedTo('link');
              setFailure('');
              window.setTimeout(() => linkInput.current?.focus(), 0);
            }}
            disabled={busy}
          >
            Use a different link
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form className="stack" onSubmit={(e) => void check(e)} noValidate>
      {replacing && <h3 className="step-heading">Swap for a different song</h3>}
      {failure && <Notice kind="error">{failure}</Notice>}
      <Field
        label="YouTube link"
        hint="Paste a link from YouTube or YouTube Music. Nobody else sees your pick until the reveal."
        error={linkError}
      >
        {(props) => (
          <input
            {...props}
            ref={linkInput}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://youtu.be/…"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
        )}
      </Field>
      <div className="actions">
        <Button type="submit" kind="primary" busy={busy}>
          Check link
        </Button>
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

// ------------------------------------------------------------------------------ edit details

function EditDetails({
  leagueId,
  roundIndex,
  song,
  onDone,
  onCancel,
}: {
  leagueId: string;
  roundIndex: number;
  song: SubmissionView;
  onDone: (response: {
    submission: SubmissionView;
    warnings: SubmissionWarning[];
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [artist, setArtist] = useState(song.artist);
  const [comment, setComment] = useState(song.comment ?? '');
  const [artistError, setArtistError] = useState('');
  const [commentError, setCommentError] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const artistInput = useRef<HTMLInputElement>(null);
  const commentInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => artistInput.current?.focus(), []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailure('');
    const artistCheck = cleanArtist(artist);
    const commentCheck = cleanComment(comment);
    setArtistError(artistCheck.ok ? '' : artistCheck.message);
    setCommentError(commentCheck.ok ? '' : commentCheck.message);
    if (!artistCheck.ok) return artistInput.current?.focus();
    if (!commentCheck.ok) return commentInput.current?.focus();
    setBusy(true);
    try {
      await onDone(
        await api.editSong(leagueId, roundIndex, song.id, {
          artist: artistCheck.value ?? song.artist,
          comment: commentCheck.value,
        }),
      );
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack" onSubmit={(e) => void save(e)} noValidate>
      <h3 className="step-heading">Edit details</h3>
      {failure && <Notice kind="error">{failure}</Notice>}
      <Field label="Artist" error={artistError}>
        {(props) => (
          <input
            {...props}
            ref={artistInput}
            type="text"
            value={artist}
            onChange={(e) => setArtist(e.target.value)}
          />
        )}
      </Field>
      <Field
        label="Comment"
        hint={`Optional. Up to ${COMMENT_MAX_LENGTH} characters.`}
        error={commentError}
      >
        {(props) => (
          <textarea
            {...props}
            ref={commentInput}
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        )}
      </Field>
      <div className="actions">
        <Button type="submit" kind="primary" busy={busy}>
          Save changes
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
