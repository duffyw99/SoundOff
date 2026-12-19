import { useState } from 'react';
import { api } from '../../api';
import { copyText } from '../../clipboard';
import { Button, Notice } from '../../components/ui';
import { usePageTitle } from '../../title';
import { useLeague } from './context';

export const inviteLink = (token: string) => `${window.location.origin}/join/${token}`;

export const shareMessage = (leagueName: string, link: string) =>
  `Join my music league "${leagueName}" on SoundOff!\n\nOpen this link and ask to join. I will approve you:\n${link}`;

export function Invite() {
  usePageTitle('Invite');
  const { league, reload } = useLeague();
  const token = league.inviteToken ?? null;
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const [confirm, setConfirm] = useState<'regenerate' | 'revoke' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const link = token ? inviteLink(token) : '';
  const text = message ?? (token ? shareMessage(league.name, link) : '');

  async function copy(what: string, value: string) {
    setCopied(
      (await copyText(value))
        ? `${what} copied.`
        : 'Could not copy. Select the text and copy it by hand.',
    );
  }

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setMessage(null);
      setConfirm(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="stack">
      <h1>Invite</h1>
      {error && <Notice kind="error">{error}</Notice>}
      {!token ? (
        <>
          <Notice>
            The invite link is turned off. No one can ask to join until you turn it on.
          </Notice>
          <Button
            kind="primary"
            busy={busy}
            onClick={() => void change(() => api.regenerateInvite(league.id))}
          >
            Turn on invite link
          </Button>
        </>
      ) : (
        <>
          <section className="group" aria-labelledby="link-h">
            <h2 id="link-h">Your link</h2>
            <p>Anyone with this link can ask to join. Nobody gets in until you approve them.</p>
            <div className="copy-box">
              <input type="text" readOnly value={link} aria-label="Invite link" />
              <Button onClick={() => void copy('Link', link)}>Copy link</Button>
            </div>
          </section>
          <section className="group" aria-labelledby="msg-h">
            <h2 id="msg-h">Message</h2>
            <label htmlFor="share-message" className="hint">
              Edit it if you like, then copy it into your group chat.
            </label>
            <textarea
              id="share-message"
              rows={6}
              value={text}
              onChange={(e) => setMessage(e.target.value)}
            />
            <div className="actions">
              <Button onClick={() => void copy('Message', text)}>Copy message</Button>
            </div>
          </section>
          <p role="status" className="hint">
            {copied}
          </p>
          <section className="group" aria-labelledby="manage-h">
            <h2 id="manage-h">Manage</h2>
            {confirm ? (
              <div className="row-confirm">
                <p>
                  {confirm === 'regenerate'
                    ? 'Make a new link? The old link will stop working. Pending requests stay.'
                    : 'Turn off the link? No one can ask to join until you turn it on again.'}
                </p>
                <div className="actions">
                  <Button
                    kind="danger"
                    busy={busy}
                    onClick={() =>
                      void change(() =>
                        confirm === 'regenerate'
                          ? api.regenerateInvite(league.id)
                          : api.revokeInvite(league.id),
                      )
                    }
                  >
                    {confirm === 'regenerate' ? 'Make new link' : 'Turn off link'}
                  </Button>
                  <Button disabled={busy} onClick={() => setConfirm(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="actions">
                <Button onClick={() => setConfirm('regenerate')}>Make a new link…</Button>
                <Button onClick={() => setConfirm('revoke')}>Turn off link…</Button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
