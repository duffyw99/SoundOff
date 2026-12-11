/**
 * Cleaning and checking of short user-entered text (display names, league names).
 * Pure functions shared by the server (which enforces them) and the web app (which uses them to
 * give feedback while typing).
 */

export type TextFailure = 'empty' | 'too-long' | 'invalid-characters';

export type TextResult = { ok: true; value: string } | { ok: false; reason: TextFailure };

export const DISPLAY_NAME_MAX = 30;
export const LEAGUE_NAME_MAX = 60;

// Control characters (\p{Cc}) and invisible formatting characters (\p{Cf}: zero-width spaces,
// right-to-left overrides, and so on) are refused, except the zero-width joiner that emoji
// sequences need. "<" and ">" are refused so a name can never be mistaken for markup.
const FORBIDDEN = /[\p{Cc}\p{Cf}<>]/u;
const ZERO_WIDTH_JOINER = '\u200d';

/** Normalizes and checks short text. Length is counted in Unicode characters, not UTF-16 units. */
export function normalizeShortText(input: string, maxLength: number): TextResult {
  const value = input.normalize('NFC').replace(/\s+/gu, ' ').trim();

  if (value.length === 0) return { ok: false, reason: 'empty' };
  if (FORBIDDEN.test(value.replaceAll(ZERO_WIDTH_JOINER, ''))) {
    return { ok: false, reason: 'invalid-characters' };
  }
  if ([...value].length > maxLength) return { ok: false, reason: 'too-long' };
  return { ok: true, value };
}

export const normalizeDisplayName = (input: string): TextResult =>
  normalizeShortText(input, DISPLAY_NAME_MAX);

export const normalizeLeagueName = (input: string): TextResult =>
  normalizeShortText(input, LEAGUE_NAME_MAX);
