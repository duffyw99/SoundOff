import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { RecoveryPanel } from '../components/RecoveryPanel';
import { Button, Field, Notice } from '../components/ui';
import { useSession } from '../session';
import { usePageTitle } from '../title';

/** One-time creation of the first account (the owner), using the setup code from Secret Manager. */
export function Setup() {
  usePageTitle('Set up');
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.setup(code, name);
      setRecovery(result.recoveryToken);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 404) setError('Setup is not turned on for this server.');
      else if (err.status === 409)
        setError('Setup has already been done. Sign in with your recovery link instead.');
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (recovery) {
    return (
      <RecoveryPanel
        token={recovery}
        onContinue={async () => {
          await refresh();
          navigate('/');
        }}
      />
    );
  }

  return (
    <form onSubmit={submit} className="stack">
      <h1>Set up SoundOff</h1>
      <p>Create the first account. You need the setup code that was stored with the server.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <Field label="Setup code">
        {(props) => (
          <input
            {...props}
            type="password"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </Field>
      <Field label="Your name" hint="Other people in your leagues will see this.">
        {(props) => (
          <input
            {...props}
            type="text"
            autoComplete="nickname"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" kind="primary" busy={busy}>
        Create account
      </Button>
    </form>
  );
}
