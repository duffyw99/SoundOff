/**
 * Where someone was in a round's playlist, kept for the browser session (FR-6.6). Storage can be
 * missing or refuse to work (private browsing, a full disk), and the player has to work without
 * it, so every use is guarded.
 */
export interface Remembered {
  trackId: string;
  seconds: number;
}

const key = (leagueId: string, round: number) => `soundoff:player:${leagueId}:${round}`;

export function readRemembered(leagueId: string, round: number): Remembered | null {
  try {
    const raw = window.sessionStorage.getItem(key(leagueId, round));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'trackId' in value &&
      typeof value.trackId === 'string' &&
      'seconds' in value &&
      typeof value.seconds === 'number' &&
      Number.isFinite(value.seconds)
    ) {
      return { trackId: value.trackId, seconds: Math.max(0, value.seconds) };
    }
  } catch {
    // Nothing remembered.
  }
  return null;
}

export function writeRemembered(leagueId: string, round: number, value: Remembered): void {
  try {
    window.sessionStorage.setItem(key(leagueId, round), JSON.stringify(value));
  } catch {
    // Not remembering is fine.
  }
}
