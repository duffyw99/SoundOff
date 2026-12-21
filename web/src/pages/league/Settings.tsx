import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { PacingField, ThemeStyleField } from '../../components/leagueChoices';
import { Button, Field, Notice } from '../../components/ui';
import { useSession } from '../../session';
import { usePageTitle } from '../../title';
import { useLeague } from './context';
import { parseForm, toForm } from './settingsForm';
import type { FieldErrors, SettingsForm } from './settingsForm';

export function Settings() {
  usePageTitle('Settings');
  const { league, reload } = useLeague();
  const [form, setForm] = useState<SettingsForm>(() => toForm(league.name, league.settings));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLFormElement>(null);
  const [attempt, setAttempt] = useState(0);

  // After a failed save, move focus to the first field with a problem.
  useEffect(() => {
    if (attempt > 0) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt]);

  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailure('');
    setSaved(false);
    const parsed = parseForm(form, league.settings);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      setAttempt((n) => n + 1);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api.updateLeague(league.id, { name: parsed.name, settings: parsed.settings });
      await reload();
      setSaved(true);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Once rounds exist, the settings they were built from cannot change.
  const locked = league.launched;
  const LOCKED_NOTE = 'Locked because the league has been launched.';

  const number = (key: keyof SettingsForm, label: string, hint?: string, lock = false) => (
    <Field label={label} hint={lock && locked ? LOCKED_NOTE : hint} error={errors[key]}>
      {(props) => (
        <input
          {...props}
          type="text"
          inputMode="numeric"
          disabled={lock && locked}
          value={form[key] as string}
          onChange={(e) => set(key, e.target.value as never)}
        />
      )}
    </Field>
  );

  return (
    <div className="stack">
      <form onSubmit={submit} noValidate ref={root} className="stack">
        <h1>Settings</h1>
        {failure && <Notice kind="error">{failure}</Notice>}
        {saved && <Notice kind="ok">Settings saved.</Notice>}

        <section className="group" aria-labelledby="s-league">
          <h2 id="s-league">League</h2>
          <Field label="League name" error={errors.name}>
            {(props) => (
              <input
                {...props}
                type="text"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
              />
            )}
          </Field>
          {number('rounds', 'Rounds', undefined, true)}
          {number('songsPerPlayer', 'Songs per player each round')}
        </section>

        <section className="group" aria-labelledby="s-voting">
          <h2 id="s-voting">Voting</h2>
          {number('upvotePool', 'Upvote points each player gets')}
          {number('perSongCap', 'Most points for one song')}
          <label className="check">
            <input
              type="checkbox"
              checked={form.downvotesEnabled}
              onChange={(e) => set('downvotesEnabled', e.target.checked)}
            />
            <span>Allow downvotes</span>
          </label>
          {form.downvotesEnabled && number('downvotePool', 'Downvote points each player gets')}
          <Field label="Comments during voting">
            {(props) => (
              <select
                {...props}
                value={form.commentVisibility}
                onChange={(e) =>
                  set('commentVisibility', e.target.value as SettingsForm['commentVisibility'])
                }
              >
                <option value="anonymous">Show, without names</option>
                <option value="hidden">Hide until the reveal</option>
              </select>
            )}
          </Field>
          <Field label="Same artist twice">
            {(props) => (
              <select
                {...props}
                value={form.duplicateArtist}
                onChange={(e) =>
                  set('duplicateArtist', e.target.value as SettingsForm['duplicateArtist'])
                }
              >
                <option value="off">Allow</option>
                <option value="warn">Warn</option>
                <option value="block">Block</option>
              </select>
            )}
          </Field>
        </section>

        <section className="group" aria-labelledby="s-time">
          <h2 id="s-time">Timing</h2>
          {number('submissionDays', 'Days to submit songs', undefined, true)}
          {number('votingDays', 'Days to vote', undefined, true)}
          <PacingField
            value={form.pacing}
            onChange={(v) => set('pacing', v)}
            disabled={locked}
            lockedNote={locked ? LOCKED_NOTE : undefined}
          />
          <ThemeStyleField
            value={form.themeStyle}
            onChange={(v) => set('themeStyle', v)}
            disabled={locked}
            lockedNote={locked ? LOCKED_NOTE : undefined}
          />
          {number('maxSongMinutes', 'Longest song (minutes)')}
          <Field
            label="Countries where members live"
            hint="Optional. Two-letter codes separated by commas, such as US, CA, GB."
            error={errors.memberRegions}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                value={form.memberRegions}
                onChange={(e) => set('memberRegions', e.target.value)}
              />
            )}
          </Field>
        </section>

        <Button type="submit" kind="primary" busy={busy}>
          Save settings
        </Button>
      </form>
      <DeleteLeague leagueId={league.id} leagueName={league.name} />
    </div>
  );
}

/** Deleting a league is final, so the admin has to type its name. */
function DeleteLeague({ leagueId, leagueName }: { leagueId: string; leagueName: string }) {
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const matches = typed.trim() === leagueName;

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!matches || sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure('');
    try {
      await api.deleteLeague(leagueId, typed.trim());
      await refresh();
      navigate('/', { replace: true });
    } catch (e) {
      setFailure((e as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="group" aria-labelledby="delete-league">
      <h2 id="delete-league">Delete this league</h2>
      <p>
        This removes the league for everyone: its members, rounds, songs and invite link. It cannot
        be undone.
      </p>
      {!open ? (
        <Button ref={trigger} kind="danger" onClick={() => setOpen(true)}>
          Delete league…
        </Button>
      ) : (
        <form className="row-confirm stack" onSubmit={(e) => void confirm(e)}>
          {failure && <Notice kind="error">{failure}</Notice>}
          <Field label={`Type ${leagueName} to confirm`}>
            {(props) => (
              <input
                {...props}
                ref={input}
                type="text"
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            )}
          </Field>
          <div className="actions">
            <Button type="submit" kind="danger" busy={busy} disabled={!matches}>
              Delete this league for good
            </Button>
            <Button
              type="button"
              onClick={() => {
                setOpen(false);
                setTyped('');
                setFailure('');
                requestAnimationFrame(() => trigger.current?.focus());
              }}
            >
              Keep it
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
