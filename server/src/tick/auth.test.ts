import { createSign, generateKeyPairSync } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { describe, expect, it } from 'vitest';
import {
  createGoogleVerifier,
  createTickAuthorizer,
  loadTickAuthSettings,
  type TickAuthSettings,
  type TokenVerifier,
} from './auth';

const AUDIENCE = 'https://soundoff-dev-example.a.run.app';
const CALLER = 'soundoff-scheduler@example-project.iam.gserviceaccount.com';

describe('loadTickAuthSettings', () => {
  it('reads and trims the audience and caller', () => {
    expect(
      loadTickAuthSettings({
        NODE_ENV: 'production',
        INTERNAL_TICK_AUDIENCE: ` ${AUDIENCE} `,
        INTERNAL_TICK_CALLER: CALLER,
      }),
    ).toEqual({ bypass: false, audience: AUDIENCE, callerEmail: CALLER });
  });

  it('treats empty values as not configured', () => {
    expect(
      loadTickAuthSettings({ INTERNAL_TICK_AUDIENCE: '', INTERNAL_TICK_CALLER: '  ' }),
    ).toEqual({ bypass: false, audience: undefined, callerEmail: undefined });
  });

  it('allows the bypass only in development', () => {
    expect(
      loadTickAuthSettings({ NODE_ENV: 'development', ALLOW_UNAUTHENTICATED_TICK: 'true' }).bypass,
    ).toBe(true);
  });

  it.each([['production'], ['test'], [undefined], ['']])(
    'refuses to start with the bypass on when NODE_ENV is %j',
    (nodeEnv) => {
      expect(() =>
        loadTickAuthSettings({ NODE_ENV: nodeEnv, ALLOW_UNAUTHENTICATED_TICK: 'true' }),
      ).toThrow(/only allowed when NODE_ENV=development/);
    },
  );

  it.each([['false'], ['TRUE'], ['1'], ['yes'], [undefined]])(
    'does not enable the bypass for %j',
    (value) => {
      expect(
        loadTickAuthSettings({ NODE_ENV: 'development', ALLOW_UNAUTHENTICATED_TICK: value }).bypass,
      ).toBe(false);
    },
  );
});

describe('createTickAuthorizer (with a stub verifier)', () => {
  const configured: TickAuthSettings = { bypass: false, audience: AUDIENCE, callerEmail: CALLER };
  const good: TokenVerifier = async () => ({ email: CALLER, emailVerified: true });

  it('lets everything through in bypass mode, without calling the verifier', async () => {
    let called = false;
    const authorize = createTickAuthorizer({ bypass: true }, async () => {
      called = true;
      return {};
    });
    expect(await authorize(undefined)).toEqual({ ok: true });
    expect(called).toBe(false);
  });

  it('fails closed with 503 when the audience, caller, or verifier is missing', async () => {
    for (const [settings, verifier] of [
      [{ bypass: false, callerEmail: CALLER }, good],
      [{ bypass: false, audience: AUDIENCE }, good],
      [{ bypass: false }, good],
      [configured, undefined],
    ] as const) {
      const result = await createTickAuthorizer(settings, verifier)('Bearer abc');
      expect(result).toMatchObject({ ok: false, status: 503 });
    }
  });

  it.each([[undefined], [''], ['abc'], ['Basic abc'], ['Bearer'], ['Bearer   ']])(
    'answers 401 when the header is %j',
    async (header) => {
      expect(await createTickAuthorizer(configured, good)(header)).toMatchObject({
        ok: false,
        status: 401,
      });
    },
  );

  it('answers 401 when the token does not verify', async () => {
    const bad: TokenVerifier = async () => {
      throw new Error('invalid signature');
    };
    expect(await createTickAuthorizer(configured, bad)('Bearer abc')).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('answers 403 when the token has no verified email', async () => {
    for (const caller of [{}, { email: CALLER }, { email: CALLER, emailVerified: false }]) {
      const result = await createTickAuthorizer(configured, async () => caller)('Bearer abc');
      expect(result).toMatchObject({ ok: false, status: 403 });
    }
  });

  it('answers 403 for a valid token from a different service account', async () => {
    const other: TokenVerifier = async () => ({
      email: 'someone-else@example-project.iam.gserviceaccount.com',
      emailVerified: true,
    });
    expect(await createTickAuthorizer(configured, other)('Bearer abc')).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('accepts the expected caller, ignoring case in the header scheme and the email', async () => {
    const upper: TokenVerifier = async () => ({ email: CALLER.toUpperCase(), emailVerified: true });
    expect(await createTickAuthorizer(configured, upper)('bearer abc')).toEqual({ ok: true });
  });
});

// ---- Real token verification, offline -------------------------------------------------------
// Tokens are signed with a key generated here. Only the download of Google's certificates is
// replaced; the signature, issuer, expiry and audience checks are google-auth-library's own.

const KID = 'test-key-1';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: otherPrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

class OfflineClient extends OAuth2Client {
  override async getFederatedSignonCertsAsync(): Promise<never> {
    return { certs: { [KID]: publicPem }, format: 'PEM' } as never;
  }
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signToken(
  claims: Record<string, unknown>,
  key: typeof privateKey = privateKey,
  kid = KID,
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: 'https://accounts.google.com',
    aud: AUDIENCE,
    sub: '1234567890',
    email: CALLER,
    email_verified: true,
    iat: now,
    exp: now + 3600,
    ...claims,
  };
  const data = `${b64({ alg: 'RS256', typ: 'JWT', kid })}.${b64(payload)}`;
  const signature = createSign('RSA-SHA256').update(data).sign(key).toString('base64url');
  return `${data}.${signature}`;
}

describe('createGoogleVerifier (real verification code, offline keys)', () => {
  const verify = createGoogleVerifier(AUDIENCE, new OfflineClient());
  const authorize = createTickAuthorizer(
    { bypass: false, audience: AUDIENCE, callerEmail: CALLER },
    verify,
  );

  it('accepts a correctly signed token for this audience from the expected caller', async () => {
    expect(await verify(signToken({}))).toEqual({ email: CALLER, emailVerified: true });
    expect(await authorize(`Bearer ${signToken({})}`)).toEqual({ ok: true });
  });

  it.each([
    ['a token signed with a different key', () => signToken({}, otherPrivateKey)],
    ['a token for a different audience', () => signToken({ aud: 'https://evil.example.com' })],
    ['an expired token', () => signToken({ iat: 1_000, exp: 2_000 })],
    ['a token from a different issuer', () => signToken({ iss: 'https://evil.example.com' })],
    ['a token with an unknown key id', () => signToken({}, privateKey, 'unknown-kid')],
    ['a token that is not a JWT', () => 'not.a.jwt'],
  ])('answers 401 for %s', async (_name, makeToken) => {
    expect(await authorize(`Bearer ${makeToken()}`)).toMatchObject({ ok: false, status: 401 });
  });

  it('answers 403 for a genuine token from a different service account', async () => {
    const token = signToken({ email: 'attacker@other-project.iam.gserviceaccount.com' });
    expect(await authorize(`Bearer ${token}`)).toMatchObject({ ok: false, status: 403 });
  });

  it('answers 403 when the email is not verified', async () => {
    expect(await authorize(`Bearer ${signToken({ email_verified: false })}`)).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});
