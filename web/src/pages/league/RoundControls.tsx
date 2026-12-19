import { useEffect, useRef, useState } from 'react';
import type { ActivePhase, Pacing, RoundView, RoundsResponse } from '@soundoff/shared';
import { api, ApiError } from '../../api';
import { Button, Field, Notice } from '../../components/ui';
import { toLocalInput } from '../../format';
import { describeAdvance, describeExtend } from './roundEffects';
import type { Effect } from './roundEffects';

const DAY = 24 * 60 * 60 * 1000;

type Mode = 'advance' | 'extend';

/** What the list should tell the admin once an action has finished. */
export type Outcome = { kind: 'ok' | 'error'; message: string };

/**
 * End-now and extend controls for the phase that is running. Each opens a confirmation that
 * says exactly what will move (worked out with the same rules the server uses), and the buttons
 * ignore a second click while the first is still being sent.
 */
export function RoundControls({
  leagueId,
  rounds,
  round,
  phase,
  pacing,
  now,
  onChanged,
  onStale,
  onOutcome,
}: {
  leagueId: string;
  rounds: readonly RoundView[];
  round: RoundView;
  phase: ActivePhase;
  pacing: Pacing;
  now: Date;
  onChanged: (data: RoundsResponse) => void;
  onStale: () => void;
  onOutcome: (outcome: Outcome) => void;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const deadline = phase === 'submission' ? round.submissionClosesAt : round.votingClosesAt;
  const [until, setUntil] = useState(() => {
    // The input has minute precision, so round up: rounding down would offer slightly under a day.
    const minute = 60 * 1000;
    return toLocalInput(new Date(Math.ceil((Date.parse(deadline) + DAY) / minute) * minute));
  });
  // A second click that lands before the screen has re-rendered must still be ignored.
  const sending = useRef(false);
  const triggers = useRef<Record<Mode, HTMLButtonElement | null>>({ advance: null, extend: null });
  const panel = useRef<HTMLDivElement>(null);
  const untilInput = useRef<HTMLInputElement>(null);
  const [closedFrom, setClosedFrom] = useState<Mode | null>(null);

  useEffect(() => {
    if (mode === 'extend') untilInput.current?.focus();
    else if (mode === 'advance') panel.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (mode === null && closedFrom) {
      triggers.current[closedFrom]?.focus();
      setClosedFrom(null);
    }
  }, [mode, closedFrom]);

  const noun = phase === 'submission' ? 'submissions' : 'voting';
  const target = new Date(until);
  const effect: Effect | undefined =
    mode === 'advance'
      ? describeAdvance(rounds, round.index, phase, pacing, now)
      : mode === 'extend'
        ? describeExtend(rounds, round.index, phase, target, now)
        : undefined;

  function cancel() {
    const was = mode;
    setMode(null);
    setFailure('');
    if (was) setClosedFrom(was);
  }

  async function confirm() {
    if (sending.current || !mode) return;
    sending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const response =
        mode === 'advance'
          ? await api.advanceRound(leagueId, round.index, phase)
          : await api.extendRound(leagueId, round.index, phase, target.toISOString());
      setMode(null);
      onChanged(response);
      onOutcome({
        kind: 'ok',
        message:
          mode === 'advance'
            ? `Round ${round.index}: ${noun} ended.`
            : `Round ${round.index}: ${noun} extended.`,
      });
    } catch (e) {
      const error = e as Error;
      if (error instanceof ApiError && error.status === 409) {
        // The round moved on while the confirmation was open: show where things really stand.
        setMode(null);
        onOutcome({ kind: 'error', message: error.message });
        onStale();
      } else {
        setFailure(error.message);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (mode === null) {
    return (
      <div className="actions">
        <Button
          ref={(el: HTMLButtonElement | null) => {
            triggers.current.advance = el;
          }}
          onClick={() => setMode('advance')}
        >
          End {noun} now <span className="sr-only">for round {round.index}</span>
        </Button>
        <Button
          ref={(el: HTMLButtonElement | null) => {
            triggers.current.extend = el;
          }}
          onClick={() => setMode('extend')}
        >
          Extend deadline <span className="sr-only">for round {round.index}</span>
        </Button>
      </div>
    );
  }

  const ready = effect?.ok === true;
  return (
    <div
      className="row-confirm stack"
      role="group"
      aria-labelledby={`confirm-${round.index}`}
      ref={panel}
      tabIndex={-1}
    >
      <h3 id={`confirm-${round.index}`} className="step-heading">
        {effect?.ok === true
          ? effect.headline
          : mode === 'advance'
            ? `End ${noun} for round ${round.index} now?`
            : `Extend ${noun} for round ${round.index}?`}
      </h3>
      {failure && <Notice kind="error">{failure}</Notice>}

      {mode === 'extend' && (
        <Field
          label="New deadline"
          hint="In your local time. It must be later than the current deadline."
          error={effect && effect.ok !== true ? effect.message : undefined}
        >
          {(props) => (
            <input
              {...props}
              ref={untilInput}
              type="datetime-local"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          )}
        </Field>
      )}
      {mode === 'advance' && effect && effect.ok !== true && (
        <Notice kind={effect.ok === false ? 'error' : 'info'}>{effect.message}</Notice>
      )}

      {effect?.ok === true && (
        <>
          <ul className="plain-list">
            {effect.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="row-meta">{effect.footnote}</p>
        </>
      )}

      <div className="actions">
        <Button kind="primary" busy={busy} disabled={!ready} onClick={() => void confirm()}>
          {mode === 'advance' ? `End ${noun} now` : 'Extend deadline'}
        </Button>
        <Button onClick={cancel} disabled={busy}>
          Not yet
        </Button>
      </div>
    </div>
  );
}
