import { resolveLeagueSettings } from '@soundoff/shared';
import type { LeagueSettings, Pacing, ThemeStyle } from '@soundoff/shared';

/** The form keeps everything as text so half-typed numbers are not lost. */
export interface SettingsForm {
  name: string;
  rounds: string;
  songsPerPlayer: string;
  upvotePool: string;
  perSongCap: string;
  downvotesEnabled: boolean;
  downvotePool: string;
  commentVisibility: 'anonymous' | 'hidden';
  duplicateArtist: 'off' | 'warn' | 'block';
  pacing: Pacing;
  themeStyle: ThemeStyle;
  submissionDays: string;
  votingDays: string;
  maxSongMinutes: string;
  memberRegions: string;
}

export function toForm(name: string, s: LeagueSettings): SettingsForm {
  return {
    name,
    rounds: String(s.rounds),
    songsPerPlayer: String(s.songsPerPlayer),
    upvotePool: String(s.upvotePool),
    perSongCap: String(s.perSongCap),
    downvotesEnabled: s.downvotesEnabled,
    downvotePool: String(s.downvotePool),
    commentVisibility: s.commentVisibility,
    duplicateArtist: s.duplicateArtist,
    pacing: s.pacing,
    themeStyle: s.themeStyle,
    submissionDays: String(s.submissionDays),
    votingDays: String(s.votingDays),
    maxSongMinutes: String(s.maxSongSeconds / 60),
    memberRegions: s.memberRegions.join(', '),
  };
}

export type FieldErrors = Partial<Record<keyof SettingsForm, string>>;

const whole = (text: string): number => (/^\s*\d+\s*$/.test(text) ? Number(text) : Number.NaN);

export type ParseResult =
  { ok: true; name: string; settings: LeagueSettings } | { ok: false; errors: FieldErrors };

/** Turns the form into settings, using the shared rules, and maps problems to fields. */
export function parseForm(form: SettingsForm, base: LeagueSettings): ParseResult {
  const errors: FieldErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = 'Enter a league name.';

  const regionList = form.memberRegions
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((r) => r.toUpperCase());

  const result = resolveLeagueSettings(
    {
      rounds: whole(form.rounds),
      songsPerPlayer: whole(form.songsPerPlayer),
      upvotePool: whole(form.upvotePool),
      perSongCap: whole(form.perSongCap),
      downvotesEnabled: form.downvotesEnabled,
      downvotePool: form.downvotesEnabled ? whole(form.downvotePool) : 0,
      commentVisibility: form.commentVisibility,
      duplicateArtist: form.duplicateArtist,
      pacing: form.pacing,
      themeStyle: form.themeStyle,
      submissionDays: whole(form.submissionDays),
      votingDays: whole(form.votingDays),
      maxSongSeconds: Math.round(Number(form.maxSongMinutes) * 60),
      memberRegions: regionList,
    },
    base,
  );

  if (!result.ok) {
    const map: Array<[string, keyof SettingsForm, string]> = [
      ['rounds', 'rounds', 'Enter a whole number from 1 to 100.'],
      ['songsPerPlayer', 'songsPerPlayer', 'Enter a whole number from 1 to 10.'],
      ['upvotePool', 'upvotePool', 'Enter a whole number from 1 to 100.'],
      [
        'perSongCap',
        'perSongCap',
        'Enter a whole number from 1 to 100, no more than the upvote points.',
      ],
      ['downvotePool', 'downvotePool', 'Enter a whole number from 1 to 100.'],
      ['submissionDays', 'submissionDays', 'Enter a whole number of days from 1 to 14.'],
      ['votingDays', 'votingDays', 'Enter a whole number of days from 1 to 14.'],
      ['maxSongSeconds', 'maxSongMinutes', 'Enter a length from 1 to 60 minutes.'],
      [
        'memberRegions',
        'memberRegions',
        'Use two-letter country codes such as US, CA, GB (up to 30).',
      ],
    ];
    for (const message of result.errors) {
      const hit = map.find(([key]) => message.startsWith(key));
      if (hit && !errors[hit[1]]) errors[hit[1]] = hit[2];
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (!result.ok) return { ok: false, errors: {} };
  return { ok: true, name, settings: result.value };
}
