import { describe, expect, it } from 'vitest';
import { loadApiConfig } from './config';

const GOOD_PEPPER = 'p'.repeat(48);

describe('loadApiConfig', () => {
  it('reads a complete production configuration', () => {
    const config = loadApiConfig({
      NODE_ENV: 'production',
      TOKEN_HASH_PEPPER: GOOD_PEPPER,
      OWNER_SETUP_TOKEN: 'a-long-enough-setup-token',
      LEAGUE_CREATION_POLICY: 'members',
    });
    expect(config).toMatchObject({
      pepper: GOOD_PEPPER,
      leagueCreation: 'members',
      ownerSetupToken: 'a-long-enough-setup-token',
      secureCookies: true,
      warnings: [],
    });
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['too short', 'short'],
    ['the placeholder', 'replace-me-with-a-long-random-string-0000000000'],
  ])('refuses to start in production when the pepper is %s', (_name, pepper) => {
    expect(() => loadApiConfig({ NODE_ENV: 'production', TOKEN_HASH_PEPPER: pepper })).toThrow(
      /TOKEN_HASH_PEPPER/,
    );
  });

  it('uses a development-only pepper outside production, and says so', () => {
    for (const env of [
      { NODE_ENV: 'development' },
      {},
      { NODE_ENV: 'test', TOKEN_HASH_PEPPER: 'replace-me-x' },
    ]) {
      const config = loadApiConfig(env);
      expect(config.pepper).toMatch(/development-only/);
      expect(config.warnings).toHaveLength(1);
      expect(config.secureCookies).toBe(false);
    }
  });

  it('uses a configured pepper outside production too', () => {
    const config = loadApiConfig({
      NODE_ENV: 'development',
      TOKEN_HASH_PEPPER: 'my-own-dev-pepper-value',
    });
    expect(config).toMatchObject({ pepper: 'my-own-dev-pepper-value', warnings: [] });
  });

  it('defaults league creation to the app owner only', () => {
    expect(loadApiConfig({}).leagueCreation).toBe('owner');
  });

  it('rejects an unknown league creation policy', () => {
    expect(() => loadApiConfig({ LEAGUE_CREATION_POLICY: 'everyone' })).toThrow(
      /LEAGUE_CREATION_POLICY/,
    );
  });

  it('treats an unset or placeholder setup token as "setup disabled"', () => {
    expect(loadApiConfig({}).ownerSetupToken).toBeUndefined();
    expect(loadApiConfig({ OWNER_SETUP_TOKEN: '  ' }).ownerSetupToken).toBeUndefined();
    expect(
      loadApiConfig({ OWNER_SETUP_TOKEN: 'replace-me-with-a-long-random-string' }).ownerSetupToken,
    ).toBeUndefined();
  });

  it('rejects a short setup token, which would be easy to guess', () => {
    expect(() => loadApiConfig({ OWNER_SETUP_TOKEN: 'abc123' })).toThrow(/OWNER_SETUP_TOKEN/);
  });

  it('trusts only the nearest proxy in production', () => {
    const production = loadApiConfig({ NODE_ENV: 'production', TOKEN_HASH_PEPPER: GOOD_PEPPER });
    const trust = production.trustProxy as (address: string, hop: number) => boolean;
    expect(trust('10.0.0.1', 0)).toBe(true);
    expect(trust('203.0.113.9', 1)).toBe(false);
    expect(loadApiConfig({}).trustProxy).toBe(false);
  });
});
