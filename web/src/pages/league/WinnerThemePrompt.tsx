import { useEffect, useRef, useState } from 'react';
import type { RoundView, RoundsResponse } from '@soundoff/shared';
import { Button, Notice } from '../../components/ui';
import { formatDateTime } from '../../format';
import { ThemeEditor } from './Rounds';

/**
 * In King of the Hill, the winner of round K-2 chooses round K's theme. This tells them so and
 * opens the same editor the admins use, with the preset library. It is shown only when the server
 * says this person won the choice, so it disappears once the round opens.
 */
export function WinnerThemePrompt({
  leagueId,
  round,
  onChanged,
  onStale,
}: {
  leagueId: string;
  round: RoundView;
  onChanged: (response: RoundsResponse) => void;
  onStale: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [returnFocus, setReturnFocus] = useState(false);

  useEffect(() => {
    if (!editing && returnFocus) {
      opener.current?.focus();
      setReturnFocus(false);
    }
  }, [editing, returnFocus]);

  const won = round.index - 2;
  const heading = `You won round ${won}: choose the theme for round ${round.index}`;
  const close = () => {
    setEditing(false);
    setReturnFocus(true);
  };

  return (
    <section className="panel" aria-labelledby={`won-${round.index}`}>
      <h2 id={`won-${round.index}`}>{heading}</h2>
      <p>
        {round.theme
          ? `Your theme is “${round.theme.title}”. `
          : 'Nobody sees it until the round opens. '}
        You can {round.theme ? 'change it' : 'choose it'} until round {round.index} opens on{' '}
        <time dateTime={round.submissionOpensAt}>{formatDateTime(round.submissionOpensAt)}</time>.
        If you do not, a theme from the preset library is used.
      </p>
      {saved && !editing && <Notice kind="ok">Theme saved.</Notice>}
      {editing ? (
        <ThemeEditor
          leagueId={leagueId}
          round={round}
          onSaved={(response) => {
            onChanged(response);
            setSaved(true);
            close();
          }}
          onCancel={close}
          onStale={() => {
            close();
            onStale();
          }}
        />
      ) : (
        <div className="actions">
          <Button
            ref={opener}
            kind="primary"
            onClick={() => {
              setSaved(false);
              setEditing(true);
            }}
            aria-label={`${round.theme ? 'Change' : 'Choose'} the theme for round ${round.index}`}
          >
            {round.theme ? 'Change the theme' : 'Choose the theme'}
          </Button>
        </div>
      )}
    </section>
  );
}
