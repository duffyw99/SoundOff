import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../session';
import { Button, Loading, Notice } from './ui';

export function SignedOutPanel() {
  return (
    <div className="stack">
      <h1>You are not signed in</h1>
      <p>
        SoundOff is private. To join a league, open the invite link you were sent. If you already
        have an account in another browser, open your recovery link here.
      </p>
    </div>
  );
}

/** Shows `children` only for a signed-in person; otherwise explains what to do. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const { state, refresh } = useSession();
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'error') {
    return (
      <div className="stack">
        <Notice kind="error">{state.message}</Notice>
        <Button onClick={() => void refresh()}>Try again</Button>
      </div>
    );
  }
  if (state.status === 'signedOut') return <SignedOutPanel />;
  return <>{children}</>;
}

export function BackHome() {
  return <Link to="/">Back to home</Link>;
}
