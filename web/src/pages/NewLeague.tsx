import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Button, Field, Notice } from '../components/ui';
import { useSession } from '../session';
import { usePageTitle } from '../title';

export function NewLeague() {
  usePageTitle('New league');
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const league = await api.createLeague(name);
      await refresh();
      navigate(`/leagues/${league.id}/invite`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <h1>Create a league</h1>
      {error && <Notice kind="error">{error}</Notice>}
      <Field label="League name">
        {(props) => (
          <input {...props} type="text" value={name} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      <Button type="submit" kind="primary" busy={busy}>
        Create league
      </Button>
    </form>
  );
}
