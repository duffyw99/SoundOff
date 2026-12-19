/**
 * Round themes (FR-4.1 to FR-4.6): their shape, who may set them and when, and the automatic
 * fallback so that no round ever waits for a theme.
 */
import { normalizeShortText } from './text';
import type { TextFailure } from './text';
import type { ThemeStyle } from './league';
import type { RoundPhase } from './roundPhase';
import type { ThemePreset } from './themePresets';

export const THEME_TITLE_MAX = 60;
export const THEME_DESCRIPTION_MAX = 300;

export interface Theme {
  title: string;
  description: string;
}

export type ThemeResult =
  { ok: true; value: Theme } | { ok: false; field: 'title' | 'description'; reason: TextFailure };

/** Cleans a theme. The title is required, the description is optional. */
export function normalizeTheme(input: { title: unknown; description?: unknown }): ThemeResult {
  if (typeof input.title !== 'string') return { ok: false, field: 'title', reason: 'empty' };
  const title = normalizeShortText(input.title, THEME_TITLE_MAX);
  if (!title.ok) return { ok: false, field: 'title', reason: title.reason };

  const raw = input.description;
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: { title: title.value, description: '' } };
  }
  if (typeof raw !== 'string')
    return { ok: false, field: 'description', reason: 'invalid-characters' };
  const description = normalizeShortText(raw, THEME_DESCRIPTION_MAX);
  if (!description.ok) {
    // Only whitespace counts as "no description".
    if (description.reason === 'empty')
      return { ok: true, value: { title: title.value, description: '' } };
    return { ok: false, field: 'description', reason: description.reason };
  }
  return { ok: true, value: { title: title.value, description: description.value } };
}

/** Who set a round's theme. */
export type ThemeSetBy = 'admin' | 'winner' | 'automatic';

/** What the theme rule needs to know about each round of the league. */
export interface ThemeRoundFacts {
  /** 1-based round number. */
  index: number;
  phase: RoundPhase;
  /** Set when the round is revealed (Milestone 4). Absent before that, and for a void round. */
  winnerUserId?: string;
}

export interface ThemeEditQuery {
  style: ThemeStyle;
  /** The round whose theme someone wants to set (1-based). */
  roundIndex: number;
  userId: string;
  userIsAdmin: boolean;
  /** Every round of the league. */
  rounds: readonly ThemeRoundFacts[];
}

/** King of the Hill: the winner of round N sets round N + this many (FR-4.4). */
export const KING_OF_THE_HILL_OFFSET = 2;

/**
 * Who may set a round's theme right now: 'admin', 'winner', or null for nobody.
 *
 * Nobody can change a theme once its round has opened. Admins can set any round that has not
 * opened. In King of the Hill leagues the winner of round N may also set round N + 2, but only
 * once round N is revealed (so the winner is known) and only until round N + 2 opens. Rounds 1
 * and 2 therefore always belong to the admins. The winner is one person, so nobody else gets this.
 */
export function themeEditor(query: ThemeEditQuery): 'admin' | 'winner' | null {
  const round = query.rounds.find((r) => r.index === query.roundIndex);
  if (!round || round.phase !== 'scheduled') return null;
  if (query.userIsAdmin) return 'admin';
  if (query.style !== 'kingOfTheHill') return null;

  const source = query.rounds.find((r) => r.index === query.roundIndex - KING_OF_THE_HILL_OFFSET);
  if (!source || source.phase !== 'revealed') return null;
  return source.winnerUserId !== undefined && source.winnerUserId === query.userId
    ? 'winner'
    : null;
}

/** True when a round has opened with no theme, so the automatic fallback must fill it. */
export function needsAutomaticTheme(round: { phase: RoundPhase; theme?: Theme | null }): boolean {
  return round.phase !== 'scheduled' && (!round.theme || round.theme.title.trim() === '');
}

/** A small, stable string hash (FNV-1a) so the same league and round always pick the same theme. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Chooses the preset for a round that opened with no theme. Presets already used in the league
 * are skipped (unless every preset has been used). The same inputs always give the same answer,
 * so a repeated tick cannot pick a different theme.
 */
export function pickAutomaticTheme(
  presets: readonly ThemePreset[],
  usedTitles: Iterable<string>,
  seed: string,
): ThemePreset {
  if (presets.length === 0) throw new Error('No preset themes to choose from.');
  const used = new Set([...usedTitles].map((t) => t.trim().toLowerCase()));
  const fresh = presets.filter((p) => !used.has(p.title.toLowerCase()));
  const pool = fresh.length > 0 ? fresh : presets;
  return pool[hash(seed) % pool.length] as ThemePreset;
}
