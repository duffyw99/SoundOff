import { phaseAt } from '@soundoff/shared';
import type { RoundPhase, RoundView } from '@soundoff/shared';

export const PHASE_LABEL: Record<RoundPhase, string> = {
  scheduled: 'Not open yet',
  submission: 'Taking songs',
  voting: 'Voting',
  revealed: 'Revealed',
};

/** The phase right now, by this device's clock. The server decides what is allowed; this is for display. */
export const phaseNow = (round: RoundView, now: Date): RoundPhase => phaseAt(round, now);

/**
 * The round a player should be looking at: the one running now, else the next one to open, else
 * the last one (a finished league). Rounds never overlap, so at most one is running.
 */
export function currentRound(rounds: readonly RoundView[], now: Date): RoundView | undefined {
  const running = rounds.find((r) => {
    const phase = phaseNow(r, now);
    return phase === 'submission' || phase === 'voting';
  });
  return (
    running ?? rounds.find((r) => phaseNow(r, now) === 'scheduled') ?? rounds[rounds.length - 1]
  );
}
