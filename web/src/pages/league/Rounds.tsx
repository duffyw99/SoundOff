import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  MAX_START_AHEAD_MS,
  THEME_CATEGORY_LABELS,
  THEME_DESCRIPTION_MAX,
  THEME_PRESETS,
  THEME_TITLE_MAX,
  generateSchedule,
  normalizeTheme,
} from '@soundoff/shared';
import type { LeagueView, Pacing, RoundView, RoundsResponse, ThemeStyle } from '@soundoff/shared';
import { api } from '../../api';
import { PacingField, ThemeStyleField } from '../../components/leagueChoices';
import { Button, Field, Loading, Notice, Tag } from '../../components/ui';
import { formatDateTime, suggestedStart } from '../../format';
import { useAsync, useNow } from '../../hooks';
import { usePageTitle } from '../../title';
import { useLeague } from './context';
import { RoundControls } from './RoundControls';
import type { Outcome } from './RoundControls';
import { PHASE_LABEL, phaseNow } from './roundState';

/** The rounds an admin always sets themselves, in a King of the Hill league (FR-4.4). */
const ADMIN_ROUNDS_IN_KING_OF_THE_HILL = 2;

export function Rounds() {
  usePageTitle('Rounds');
  const { league, reload } = useLeague();
  const rounds = useAsync(() => api.rounds(league.id), league.id);
  const [latest, setLatest] = useState<RoundsResponse | undefined>(undefined);
  const data = latest ?? rounds.data;

  // A fresh load replaces anything saved from this screen.
  useEffect(() => setLatest(undefined), [rounds.data]);

  if (rounds.loading && !data) return <Loading />;
  if (!data) {
    return (
      <div className="stack">
        <h1>Rounds</h1>
        <Notice kind="error">{rounds.error?.message ?? 'Could not load the rounds.'}</Notice>
        <Button onClick={() => void rounds.reload()}>Try again</Button>
      </div>
    );
  }

  if (!data.launched) {
    return (
      <LaunchForm
        league={league}
        onLaunched={async (response) => {
          setLatest(response);
          await reload();
        }}
      />
    );
  }
  return (
    <RoundList
      league={league}
      data={data}
      onChanged={setLatest}
      onStale={() => void rounds.reload()}
    />
  );
}

// ------------------------------------------------------------------------------ launch form

function LaunchForm({
  league,
  onLaunched,
}: {
  league: LeagueView;
  onLaunched: (response: RoundsResponse) => Promise<void>;
}) {
  const { settings } = league;
  const [start, setStart] = useState(() => suggestedStart());
  const [pacing, setPacing] = useState<Pacing>(settings.pacing);
  const [themeStyle, setThemeStyle] = useState<ThemeStyle>(settings.themeStyle);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const startField = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  const startDate = new Date(start);
  const now = new Date();
  const schedule = generateSchedule(startDate, settings, now);
  const tooFar =
    !Number.isNaN(startDate.getTime()) && startDate.getTime() - now.getTime() > MAX_START_AHEAD_MS;
  const startError = tooFar
    ? 'That is more than a year away. Check the date.'
    : !schedule.ok
      ? schedule.reason === 'invalid-settings'
        ? ''
        : schedule.message
      : '';
  const planned = schedule.ok && !tooFar ? schedule.rounds : [];
  const kingOfTheHill = themeStyle === 'kingOfTheHill';

  useEffect(() => {
    if (confirming) confirmButton.current?.focus();
  }, [confirming]);

  function review() {
    if (startError || planned.length === 0) {
      startField.current?.focus();
      return;
    }
    setFailure('');
    setConfirming(true);
  }

  async function launch() {
    setBusy(true);
    setFailure('');
    try {
      // Pacing and theme style are league settings, so they are saved first if they changed.
      if (pacing !== settings.pacing || themeStyle !== settings.themeStyle) {
        await api.updateLeague(league.id, { settings: { pacing, themeStyle } });
      }
      await onLaunched(await api.launch(league.id, startDate.toISOString()));
    } catch (e) {
      setFailure((e as Error).message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  const first = planned[0];
  const last = planned[planned.length - 1];

  return (
    <form
      className="stack"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        review();
      }}
    >
      <h1>Launch the league</h1>
      <p>
        Choose when round 1 opens. Every round is scheduled from that moment, one after another, and
        members are told as each one opens.
      </p>
      {failure && <Notice kind="error">{failure}</Notice>}

      <Field
        label="Round 1 opens"
        hint="In your local time. Everyone else sees it in theirs."
        error={startError}
      >
        {(props) => (
          <input
            {...props}
            ref={startField}
            type="datetime-local"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setConfirming(false);
            }}
          />
        )}
      </Field>

      <PacingField
        value={pacing}
        onChange={(v) => {
          setPacing(v);
          setConfirming(false);
        }}
      />
      <ThemeStyleField
        value={themeStyle}
        onChange={(v) => {
          setThemeStyle(v);
          setConfirming(false);
        }}
      />

      <section className="group" aria-labelledby="schedule-heading">
        <h2 id="schedule-heading">Schedule</h2>
        <p>
          {settings.rounds} {settings.rounds === 1 ? 'round' : 'rounds'}, each with{' '}
          {settings.submissionDays} {settings.submissionDays === 1 ? 'day' : 'days'} to submit songs
          and {settings.votingDays} {settings.votingDays === 1 ? 'day' : 'days'} to vote.{' '}
          <Link to={`/leagues/${league.id}/settings`}>Change these in Settings</Link> before you
          launch.
        </p>
        {first && last ? (
          <>
            <p>
              Round 1 opens <strong>{formatDateTime(first.submissionOpensAt)}</strong>. The last
              round closes <strong>{formatDateTime(last.votingClosesAt)}</strong>.
            </p>
            {kingOfTheHill && <KingOfTheHillNote rounds={settings.rounds} />}
            <details className="fold">
              <summary>See every round</summary>
              <ul className="rows">
                {planned.map((round) => (
                  <li className="row" key={round.index}>
                    <div className="row-head">
                      <span className="row-name">Round {round.index}</span>
                      <span className="row-meta">{themeSetter(round.index, kingOfTheHill)}</span>
                    </div>
                    <p className="row-meta">
                      Opens {formatDateTime(round.submissionOpensAt)}
                      <br />
                      Voting from {formatDateTime(round.submissionClosesAt)}
                      <br />
                      Closes {formatDateTime(round.votingClosesAt)}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : (
          <p className="empty">Choose a start time to see the schedule.</p>
        )}
      </section>

      {confirming ? (
        <div className="row-confirm" role="group" aria-label="Confirm launch">
          <p>
            <strong>Launch with these dates?</strong> Once launched, the number of rounds, the
            length of each phase, the pacing and the theme style cannot be changed.
          </p>
          <div className="actions">
            <Button kind="primary" busy={busy} onClick={() => void launch()} ref={confirmButton}>
              Launch league
            </Button>
            <Button onClick={() => setConfirming(false)} disabled={busy}>
              Not yet
            </Button>
          </div>
        </div>
      ) : (
        <Button type="submit" kind="primary">
          Review and launch
        </Button>
      )}
    </form>
  );
}

function themeSetter(index: number, kingOfTheHill: boolean): string {
  if (!kingOfTheHill || index <= ADMIN_ROUNDS_IN_KING_OF_THE_HILL) return 'Theme: admins';
  return `Theme: winner of round ${index - ADMIN_ROUNDS_IN_KING_OF_THE_HILL}`;
}

function KingOfTheHillNote({ rounds }: { rounds: number }) {
  if (rounds <= ADMIN_ROUNDS_IN_KING_OF_THE_HILL) {
    return (
      <Notice>
        King of the Hill: with only {rounds} {rounds === 1 ? 'round' : 'rounds'}, you set every
        theme.
      </Notice>
    );
  }
  return (
    <Notice>
      King of the Hill: you set the themes for rounds 1 and 2. From round 3 on, the winner of round
      N sets the theme for round N + 2 while round N + 1 is running. Admins can always change a
      theme, and a round with no theme gets one from the preset library.
    </Notice>
  );
}

// ------------------------------------------------------------------------------ round list

function RoundList({
  league,
  data,
  onChanged,
  onStale,
}: {
  league: LeagueView;
  data: RoundsResponse;
  onChanged: (data: RoundsResponse) => void;
  onStale: () => void;
}) {
  const now = useNow();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeBox = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const [returnFocus, setReturnFocus] = useState<number | null>(null);
  const kingOfTheHill = league.settings.themeStyle === 'kingOfTheHill';

  // After the editor closes, focus goes back to the button that opened it.
  useEffect(() => {
    if (editing === null && returnFocus !== null) {
      editButtons.current.get(returnFocus)?.focus();
      setReturnFocus(null);
    }
  }, [editing, returnFocus]);

  // A result is announced and focused, so it is found even when the row it came from has changed.
  useEffect(() => outcomeBox.current?.focus(), [outcome]);

  const needThemes = data.rounds.filter(
    (r) =>
      r.phase === 'scheduled' &&
      r.canEditTheme &&
      !r.theme &&
      (!kingOfTheHill || r.index <= ADMIN_ROUNDS_IN_KING_OF_THE_HILL),
  ).length;

  const close = (index: number) => {
    setEditing(null);
    setReturnFocus(index);
  };

  return (
    <div className="stack">
      <h1>Rounds</h1>
      <p>
        Members see a round’s theme when the round opens.
        {kingOfTheHill && ' In King of the Hill, winners set later themes as they win.'}
      </p>
      {outcome && (
        <div ref={outcomeBox} tabIndex={-1}>
          <Notice kind={outcome.kind}>{outcome.message}</Notice>
        </div>
      )}
      {needThemes > 0 && (
        <Notice>
          {needThemes} {needThemes === 1 ? 'round still needs' : 'rounds still need'} a theme. A
          round that opens with none gets one from the preset library.
        </Notice>
      )}
      <ul className="rows">
        {data.rounds.map((round) => (
          <li className="row" key={round.index}>
            <div className="row-head">
              <h2 className="row-name round-title">Round {round.index}</h2>
              <Tag
                kind={round.phase === 'submission' || round.phase === 'voting' ? 'ok' : undefined}
              >
                {PHASE_LABEL[round.phase]}
              </Tag>
            </div>
            <p className="row-meta">
              Opens {formatDateTime(round.submissionOpensAt)} · Voting from{' '}
              {formatDateTime(round.submissionClosesAt)} · Closes{' '}
              {formatDateTime(round.votingClosesAt)}
            </p>
            <ThemeLine round={round} kingOfTheHill={kingOfTheHill} />
            {(() => {
              const phase = phaseNow(round, now);
              return phase === 'submission' || phase === 'voting' ? (
                <RoundControls
                  key={`${round.index}:${phase}:${round.version}`}
                  leagueId={league.id}
                  rounds={data.rounds}
                  round={round}
                  phase={phase}
                  pacing={league.settings.pacing}
                  now={now}
                  onChanged={onChanged}
                  onStale={onStale}
                  onOutcome={setOutcome}
                />
              ) : null;
            })()}
            {editing === round.index ? (
              <ThemeEditor
                leagueId={league.id}
                round={round}
                onSaved={(response) => {
                  onChanged(response);
                  close(round.index);
                }}
                onCancel={() => close(round.index)}
                onStale={() => {
                  close(round.index);
                  onStale();
                }}
              />
            ) : (
              round.canEditTheme && (
                <div className="actions">
                  <Button
                    ref={(el: HTMLButtonElement | null) => {
                      if (el) editButtons.current.set(round.index, el);
                      else editButtons.current.delete(round.index);
                    }}
                    onClick={() => setEditing(round.index)}
                    aria-label={`${round.theme ? 'Edit theme' : 'Set theme'} for round ${round.index}`}
                  >
                    {round.theme ? 'Edit theme' : 'Set theme'}
                  </Button>
                </div>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThemeLine({ round, kingOfTheHill }: { round: RoundView; kingOfTheHill: boolean }) {
  if (!round.theme) {
    return (
      <p className="theme-line empty-theme">
        No theme yet.
        {kingOfTheHill &&
          round.index > ADMIN_ROUNDS_IN_KING_OF_THE_HILL &&
          ` Waiting for the winner of round ${round.index - ADMIN_ROUNDS_IN_KING_OF_THE_HILL} to choose it. You can set it yourself at any time, and a preset is used if nobody does.`}
      </p>
    );
  }
  return (
    <div className="theme-line">
      <p>
        <strong>{round.theme.title}</strong>
        {round.themeSetBy === 'winner' && (
          <>
            {' '}
            <Tag>chosen by a winner</Tag>
          </>
        )}
        {round.themeSetBy === 'automatic' && (
          <>
            {' '}
            <Tag>picked automatically</Tag>
          </>
        )}
      </p>
      {round.theme.description && <p className="row-meta">{round.theme.description}</p>}
    </div>
  );
}

// ------------------------------------------------------------------------------ theme editor

export function ThemeEditor({
  leagueId,
  round,
  onSaved,
  onCancel,
  onStale,
}: {
  leagueId: string;
  round: RoundView;
  onSaved: (response: RoundsResponse) => void;
  onCancel: () => void;
  onStale: () => void;
}) {
  const [title, setTitle] = useState(round.theme?.title ?? '');
  const [description, setDescription] = useState(round.theme?.description ?? '');
  const [preset, setPreset] = useState('');
  const [titleError, setTitleError] = useState('');
  const [descriptionError, setDescriptionError] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    titleInput.current?.focus();
  }, []);

  function choosePreset(id: string) {
    setPreset(id);
    const chosen = THEME_PRESETS.find((p) => p.id === id);
    if (!chosen) return;
    setTitle(chosen.title);
    setDescription(chosen.description);
    setTitleError('');
    setDescriptionError('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailure('');
    const checked = normalizeTheme({ title, description });
    if (!checked.ok) {
      const message =
        checked.field === 'title'
          ? checked.reason === 'empty'
            ? 'Enter a title for the theme.'
            : checked.reason === 'too-long'
              ? `Keep the title to ${THEME_TITLE_MAX} characters or fewer.`
              : 'The title has characters that cannot be used.'
          : checked.reason === 'too-long'
            ? `Keep the description to ${THEME_DESCRIPTION_MAX} characters or fewer.`
            : 'The description has characters that cannot be used.';
      setTitleError(checked.field === 'title' ? message : '');
      setDescriptionError(checked.field === 'description' ? message : '');
      (checked.field === 'title' ? titleInput : descriptionInput).current?.focus();
      return;
    }
    setTitleError('');
    setDescriptionError('');
    setBusy(true);
    try {
      onSaved(await api.setTheme(leagueId, round.index, checked.value));
    } catch (e) {
      const error = e as Error & { status?: number };
      setFailure(error.message);
      // The round opened (or changed) while the editor was open: show the real state.
      if (error.status === 409) window.setTimeout(onStale, 2500);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack" onSubmit={(e) => void save(e)} noValidate>
      <h3>Theme for round {round.index}</h3>
      {failure && <Notice kind="error">{failure}</Notice>}
      <Field label="Start from a preset" hint="Optional. You can change the words afterwards.">
        {(props) => (
          <select {...props} value={preset} onChange={(e) => choosePreset(e.target.value)}>
            <option value="">Choose a preset…</option>
            {(Object.keys(THEME_CATEGORY_LABELS) as Array<keyof typeof THEME_CATEGORY_LABELS>).map(
              (category) => (
                <optgroup key={category} label={THEME_CATEGORY_LABELS[category]}>
                  {THEME_PRESETS.filter((p) => p.category === category).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        )}
      </Field>
      <Field label="Title" error={titleError}>
        {(props) => (
          <input
            {...props}
            ref={titleInput}
            type="text"
            value={title}
            maxLength={THEME_TITLE_MAX + 20}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <Field
        label="Description"
        hint={`Optional. Up to ${THEME_DESCRIPTION_MAX} characters.`}
        error={descriptionError}
      >
        {(props) => (
          <textarea
            {...props}
            ref={descriptionInput}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Field>
      <div className="actions">
        <Button type="submit" kind="primary" busy={busy}>
          Save theme
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
