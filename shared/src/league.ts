/** League settings (FR-2.2): their shape, defaults, and validation. */

export type LeagueRole = 'owner' | 'admin' | 'member';
export type DuplicateArtistMode = 'off' | 'warn' | 'block';
export type CommentVisibility = 'anonymous' | 'hidden';
/**
 * How rounds react when an admin ends a phase early. Steady keeps every later phase on its
 * scheduled time; dynamic moves everything after it earlier by the time saved.
 */
export type Pacing = 'steady' | 'dynamic';
/** Who chooses round themes: admins only, or also the previous winner ("King of the Hill"). */
export type ThemeStyle = 'admin' | 'kingOfTheHill';

export interface LeagueSettings {
  rounds: number;
  songsPerPlayer: number;
  upvotePool: number;
  perSongCap: number;
  downvotesEnabled: boolean;
  downvotePool: number;
  commentVisibility: CommentVisibility;
  duplicateArtist: DuplicateArtistMode;
  pacing: Pacing;
  themeStyle: ThemeStyle;
  submissionDays: number;
  votingDays: number;
  maxSongSeconds: number;
  /** Two-letter country codes where members live, used to check regional restrictions. */
  memberRegions: string[];
}

export const DEFAULT_LEAGUE_SETTINGS: LeagueSettings = {
  rounds: 10,
  songsPerPlayer: 1,
  upvotePool: 10,
  perSongCap: 5,
  downvotesEnabled: false,
  downvotePool: 0,
  commentVisibility: 'anonymous',
  duplicateArtist: 'warn',
  pacing: 'steady',
  themeStyle: 'admin',
  submissionDays: 3,
  votingDays: 4,
  maxSongSeconds: 600,
  memberRegions: [],
};

export type SettingsResult = { ok: true; value: LeagueSettings } | { ok: false; errors: string[] };

const KEYS = new Set(Object.keys(DEFAULT_LEAGUE_SETTINGS));

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * Applies `input` (a partial set of settings) over `base` and checks the result.
 * Unknown keys are rejected so typos are noticed. Returns every problem found, not just the first.
 */
export function resolveLeagueSettings(
  input: unknown,
  base: LeagueSettings = DEFAULT_LEAGUE_SETTINGS,
): SettingsResult {
  if (input === undefined || input === null) return resolveLeagueSettings({}, base);
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['settings must be an object'] };
  }

  const errors: string[] = [];
  const patch = input as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    if (!KEYS.has(key)) errors.push(`unknown setting "${key}"`);
  }

  const s: Record<string, unknown> = { ...base, ...patch };
  // Leagues saved before this setting existed have no value: they use the default.
  if (s.themeStyle === undefined) s.themeStyle = DEFAULT_LEAGUE_SETTINGS.themeStyle;

  if (!isInt(s.rounds, 1, 100)) errors.push('rounds must be a whole number from 1 to 100');
  if (!isInt(s.songsPerPlayer, 1, 10))
    errors.push('songsPerPlayer must be a whole number from 1 to 10');
  if (!isInt(s.upvotePool, 1, 100)) errors.push('upvotePool must be a whole number from 1 to 100');
  if (!isInt(s.perSongCap, 1, 100)) {
    errors.push('perSongCap must be a whole number from 1 to 100');
  } else if (isInt(s.upvotePool, 1, 100) && s.perSongCap > s.upvotePool) {
    errors.push('perSongCap cannot be larger than upvotePool');
  }

  if (typeof s.downvotesEnabled !== 'boolean') {
    errors.push('downvotesEnabled must be true or false');
  } else if (s.downvotesEnabled) {
    if (!isInt(s.downvotePool, 1, 100)) {
      errors.push('downvotePool must be a whole number from 1 to 100 when downvotes are enabled');
    }
  } else {
    s.downvotePool = 0; // no downvote pool without downvotes
  }

  if (s.commentVisibility !== 'anonymous' && s.commentVisibility !== 'hidden') {
    errors.push('commentVisibility must be "anonymous" or "hidden"');
  }
  if (
    s.duplicateArtist !== 'off' &&
    s.duplicateArtist !== 'warn' &&
    s.duplicateArtist !== 'block'
  ) {
    errors.push('duplicateArtist must be "off", "warn" or "block"');
  }
  if (s.themeStyle !== 'admin' && s.themeStyle !== 'kingOfTheHill') {
    errors.push('themeStyle must be "admin" or "kingOfTheHill"');
  }
  if (s.pacing !== 'steady' && s.pacing !== 'dynamic') {
    errors.push('pacing must be "steady" or "dynamic"');
  }
  if (!isInt(s.submissionDays, 1, 14))
    errors.push('submissionDays must be a whole number from 1 to 14');
  if (!isInt(s.votingDays, 1, 14)) errors.push('votingDays must be a whole number from 1 to 14');
  if (!isInt(s.maxSongSeconds, 60, 3600)) {
    errors.push('maxSongSeconds must be a whole number from 60 to 3600');
  }

  const regions = s.memberRegions;
  if (
    !Array.isArray(regions) ||
    regions.length > 30 ||
    !regions.every((r) => typeof r === 'string' && /^[A-Z]{2}$/.test(r))
  ) {
    errors.push('memberRegions must be a list of up to 30 two-letter uppercase country codes');
  } else {
    s.memberRegions = [...new Set(regions)];
  }

  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: s as unknown as LeagueSettings };
}
