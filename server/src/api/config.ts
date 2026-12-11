import type { LeagueCreationPolicy } from '../domain/me';

export interface ApiConfig {
  pepper: string;
  leagueCreation: LeagueCreationPolicy;
  ownerSetupToken: string | undefined;
  secureCookies: boolean;
  /** Passed to Fastify: believe only the nearest proxy (Cloud Run's front end) about client addresses. */
  trustProxy: boolean | ((address: string, hop: number) => boolean);
  /** Problems worth a warning at startup, such as running with a development-only secret. */
  warnings: string[];
}

const DEV_PEPPER = 'development-only-pepper-do-not-use-in-production';
const isPlaceholder = (value: string) => value.startsWith('replace-me');

/**
 * Reads the API settings from the environment. In production a missing or placeholder secret stops
 * the server from starting, because carrying on would mean weak or guessable sign-in tokens.
 */
export function loadApiConfig(env: Record<string, string | undefined>): ApiConfig {
  const production = env.NODE_ENV === 'production';
  const warnings: string[] = [];
  const clean = (value: string | undefined) => value?.trim() || undefined;

  let pepper = clean(env.TOKEN_HASH_PEPPER);
  if (production) {
    if (!pepper || isPlaceholder(pepper) || pepper.length < 32) {
      throw new Error(
        'TOKEN_HASH_PEPPER must be set to a random value of at least 32 characters in production.',
      );
    }
  } else if (!pepper || isPlaceholder(pepper)) {
    pepper = DEV_PEPPER;
    warnings.push('TOKEN_HASH_PEPPER is not set: using a development-only value.');
  }

  const policy = clean(env.LEAGUE_CREATION_POLICY) ?? 'owner';
  if (policy !== 'owner' && policy !== 'members') {
    throw new Error('LEAGUE_CREATION_POLICY must be "owner" or "members".');
  }

  let ownerSetupToken = clean(env.OWNER_SETUP_TOKEN);
  if (ownerSetupToken && isPlaceholder(ownerSetupToken)) ownerSetupToken = undefined;
  if (ownerSetupToken && ownerSetupToken.length < 16) {
    throw new Error('OWNER_SETUP_TOKEN must be at least 16 characters.');
  }

  return {
    pepper,
    leagueCreation: policy,
    ownerSetupToken,
    secureCookies: production,
    trustProxy: production ? (_address, hop) => hop < 1 : false,
    warnings,
  };
}
