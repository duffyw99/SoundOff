import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Button, Notice } from '../components/ui';
import { useSession } from '../session';
import { usePageTitle } from '../title';

/** Waits for a click so that a link preview or scanner opening the URL cannot sign anyone in. */
export function Recover() {
  usePageTitle('Sign in');
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go() {
    setBusy(true);
    setError('');
    try {
      await api.recover(token);
      await refresh();
      navigate('/');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Sign in to your account</h1>
      <p>This signs you in on this browser with your recovery link.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <Button kind="primary" busy={busy} onClick={() => void go()}>
        Sign in
      </Button>
    </div>
  );
}
