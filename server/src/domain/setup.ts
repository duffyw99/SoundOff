import type { AppConfigDoc } from './docs';
import type { Ctx } from './context';
import { DomainError } from './errors';
import { paths } from './paths';
import { prepareAccount } from './users';

export async function getAppConfig(ctx: Ctx): Promise<AppConfigDoc | undefined> {
  return ctx.db.get<AppConfigDoc>(paths.appConfig);
}

export interface BootstrappedOwner {
  userId: string;
  deviceToken: string;
  recoveryToken: string;
}

/**
 * Creates the app owner: the first account, made once with the setup token. The check and the
 * write happen in one transaction, so two simultaneous attempts cannot both succeed.
 */
export async function bootstrapOwner(ctx: Ctx, displayName: string): Promise<BootstrappedOwner> {
  const account = prepareAccount(ctx, displayName);
  await ctx.db.transact(async (tx) => {
    if (await tx.get<AppConfigDoc>(paths.appConfig)) {
      throw new DomainError('conflict', 'This app has already been set up.');
    }
    account.write(tx);
    tx.set(paths.appConfig, {
      ownerUserId: account.userId,
      createdAt: ctx.now().toISOString(),
    } satisfies AppConfigDoc);
  });
  return {
    userId: account.userId,
    deviceToken: account.deviceToken,
    recoveryToken: account.recoveryToken,
  };
}
