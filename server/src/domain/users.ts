import { TOKEN_FORMAT, hashToken } from '../auth/tokens';
import type { DocTx } from '../db/db';
import type { Ctx } from './context';
import type { TokenDoc, UserDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';

export interface SignedInUser {
  id: string;
  displayName: string;
}

export interface PreparedAccount {
  userId: string;
  /** Goes in the browser cookie. Only its hash is stored. */
  deviceToken: string;
  /** Shown to the person once. Only its hash is stored. */
  recoveryToken: string;
  /** Adds the new account's documents to a transaction. Needs no reads, and is safe to repeat. */
  write(tx: DocTx): void;
}

/**
 * Prepares a new account (the user, a first device, and a recovery link). The tokens are made
 * once, up front, so that if the surrounding transaction has to run again it writes the same values.
 */
export function prepareAccount(ctx: Ctx, displayName: string): PreparedAccount {
  const userId = `u_${ctx.token(16)}`;
  const deviceToken = ctx.token(32);
  const recoveryToken = ctx.token(32);
  const createdAt = ctx.now().toISOString();
  const recoveryHash = hashToken(recoveryToken, ctx.pepper);
  const deviceHash = hashToken(deviceToken, ctx.pepper);
  return {
    userId,
    deviceToken,
    recoveryToken,
    write(tx) {
      tx.set(paths.user(userId), { displayName, createdAt, recoveryHash } satisfies UserDoc);
      tx.set(paths.deviceToken(deviceHash), { userId, createdAt } satisfies TokenDoc);
      tx.set(paths.recoveryToken(recoveryHash), { userId, createdAt } satisfies TokenDoc);
    },
  };
}

/** Who a browser's device token belongs to, or undefined if it is unknown or malformed. */
export async function resolveDevice(
  ctx: Ctx,
  deviceToken: string | undefined,
): Promise<SignedInUser | undefined> {
  if (!deviceToken || !TOKEN_FORMAT.test(deviceToken)) return undefined;
  const device = await ctx.db.get<TokenDoc>(paths.deviceToken(hashToken(deviceToken, ctx.pepper)));
  if (!device) return undefined;
  const user = await ctx.db.get<UserDoc>(paths.user(device.userId));
  return user ? { id: device.userId, displayName: user.displayName } : undefined;
}

/**
 * Replaces the user's recovery link. The old one stops working at once. Returns the new token,
 * which the caller must show to the person, because it cannot be recovered later.
 */
export async function regenerateRecovery(ctx: Ctx, userId: string): Promise<string> {
  const token = ctx.token(32);
  const hash = hashToken(token, ctx.pepper);
  const createdAt = ctx.now().toISOString();
  await ctx.db.transact(async (tx) => {
    const user = await tx.get<UserDoc>(paths.user(userId));
    if (!user) throw new DomainError('not-found', 'Account not found.');
    if (user.recoveryHash) tx.delete(paths.recoveryToken(user.recoveryHash));
    tx.set(paths.recoveryToken(hash), { userId, createdAt } satisfies TokenDoc);
    tx.set(paths.user(userId), { ...user, recoveryHash: hash } satisfies UserDoc);
  });
  return token;
}

export interface RecoveredAccount extends SignedInUser {
  /** A new device token for the browser that used the recovery link. */
  deviceToken: string;
}

/** Signs a new browser in to an existing account using its recovery token. */
export async function recover(ctx: Ctx, recoveryToken: string): Promise<RecoveredAccount> {
  const invalid = new DomainError('not-found', 'That recovery link is not valid.');
  if (!TOKEN_FORMAT.test(recoveryToken)) throw invalid;

  const found = await ctx.db.get<TokenDoc>(
    paths.recoveryToken(hashToken(recoveryToken, ctx.pepper)),
  );
  if (!found) throw invalid;
  const user = await ctx.db.get<UserDoc>(paths.user(found.userId));
  if (!user) throw invalid;

  const deviceToken = ctx.token(32);
  await ctx.db.set(paths.deviceToken(hashToken(deviceToken, ctx.pepper)), {
    userId: found.userId,
    createdAt: ctx.now().toISOString(),
  } satisfies TokenDoc);
  return { id: found.userId, displayName: user.displayName, deviceToken };
}

/** Signs a browser out by forgetting its device token. Does nothing for an unknown token. */
export async function signOut(ctx: Ctx, deviceToken: string | undefined): Promise<void> {
  if (!deviceToken || !TOKEN_FORMAT.test(deviceToken)) return;
  await ctx.db.delete(paths.deviceToken(hashToken(deviceToken, ctx.pepper)));
}
