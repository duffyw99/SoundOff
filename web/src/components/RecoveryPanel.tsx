import { useState } from 'react';
import { copyText } from '../clipboard';
import { Button } from './ui';

/**
 * Shows a one-time recovery link. It is the only way back into the account from another browser,
 * so the person must confirm they saved it before continuing.
 */
export function RecoveryPanel({ token, onContinue }: { token: string; onContinue: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const link = `${window.location.origin}/recover/${token}`;

  return (
    <section className="panel" aria-labelledby="recovery-heading">
      <h1 id="recovery-heading">Save your recovery link</h1>
      <p>
        There are no passwords here. This link is the only way back into your account if you lose
        this browser or switch phones. It is shown once. Keep it private: anyone with it can sign in
        as you.
      </p>
      <div className="copy-box">
        <input type="text" readOnly value={link} aria-label="Your recovery link" />
        <Button onClick={async () => setCopied((await copyText(link)) ? 'yes' : 'no')}>
          Copy link
        </Button>
      </div>
      <p role="status" className="hint">
        {copied === 'yes' && 'Copied.'}
        {copied === 'no' && 'Could not copy. Select the link and copy it by hand.'}
      </p>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I have saved my recovery link somewhere safe.</span>
      </label>
      <Button kind="primary" disabled={!saved} onClick={onContinue}>
        Continue
      </Button>
    </section>
  );
}
