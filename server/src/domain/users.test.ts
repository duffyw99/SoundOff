import { describe, expect, it } from 'vitest';
import { bootstrapOwner } from './setup';
import { prepareAccount, recover, regenerateRecovery, resolveDevice } from './users';
import { makeHarness } from './testkit';

describe('accounts and devices', () => {
  it('signs a browser in with its device token', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    expect(await resolveDevice(h.ctx, owner.deviceToken)).toEqual({
      id: owner.userId,
      displayName: 'Olivia',
    });
  });

  it.each([
    [undefined],
    [''],
    ['short'],
    ['not a token!!'],
    ['a'.repeat(200)],
    ['../../etc/passwd'],
  ])('does not recognise the token %j', async (token) => {
    const h = makeHarness();
    await bootstrapOwner(h.ctx, 'Olivia');
    expect(await resolveDevice(h.ctx, token)).toBeUndefined();
  });

  it('does not recognise a well-formed but unknown token', async () => {
    const h = makeHarness();
    expect(await resolveDevice(h.ctx, h.ctx.token(32))).toBeUndefined();
  });

  it('stores only hashes of device and recovery tokens', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    const devices = await h.ctx.db.list('deviceTokens');
    const recoveries = await h.ctx.db.list('recoveryTokens');
    for (const { id } of [...devices, ...recoveries]) {
      expect(id).toMatch(/^[0-9a-f]{64}$/);
      expect(id).not.toContain(owner.deviceToken);
      expect(id).not.toContain(owner.recoveryToken);
    }
    const everything = JSON.stringify([devices, recoveries, await h.ctx.db.list('users')]);
    expect(everything).not.toContain(owner.deviceToken);
    expect(everything).not.toContain(owner.recoveryToken);
  });

  it('hashes with the pepper, so the same token hashes differently with another pepper', async () => {
    const h = makeHarness();
    const a = prepareAccount(h.ctx, 'A');
    const other = { ...h.ctx, pepper: 'another-pepper' };
    // A token created under one pepper is unknown under another.
    await h.ctx.db.transact(async (t) => a.write(t));
    expect(await resolveDevice(h.ctx, a.deviceToken)).toBeDefined();
    expect(await resolveDevice(other, a.deviceToken)).toBeUndefined();
  });
});

describe('recovery links', () => {
  it('lets a new browser sign in to the same account', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    const recovered = await recover(h.ctx, owner.recoveryToken);
    expect(recovered.id).toBe(owner.userId);
    expect(recovered.deviceToken).not.toBe(owner.deviceToken);
    expect(await resolveDevice(h.ctx, recovered.deviceToken)).toMatchObject({ id: owner.userId });
    // The original browser still works too.
    expect(await resolveDevice(h.ctx, owner.deviceToken)).toMatchObject({ id: owner.userId });
  });

  it('can be used more than once', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    await recover(h.ctx, owner.recoveryToken);
    await expect(recover(h.ctx, owner.recoveryToken)).resolves.toMatchObject({ id: owner.userId });
  });

  it('is replaced by regenerating, and the old one stops working at once', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    const fresh = await regenerateRecovery(h.ctx, owner.userId);
    expect(fresh).not.toBe(owner.recoveryToken);

    await expect(recover(h.ctx, owner.recoveryToken)).rejects.toMatchObject({ code: 'not-found' });
    await expect(recover(h.ctx, fresh)).resolves.toMatchObject({ id: owner.userId });
    expect(await h.ctx.db.list('recoveryTokens')).toHaveLength(1); // no leftovers
  });

  it('can be regenerated repeatedly', async () => {
    const h = makeHarness();
    const owner = await bootstrapOwner(h.ctx, 'Olivia');
    const first = await regenerateRecovery(h.ctx, owner.userId);
    const second = await regenerateRecovery(h.ctx, owner.userId);
    await expect(recover(h.ctx, first)).rejects.toMatchObject({ code: 'not-found' });
    await expect(recover(h.ctx, second)).resolves.toBeDefined();
    expect(await h.ctx.db.list('recoveryTokens')).toHaveLength(1);
  });

  it.each([[''], ['short'], ['../x'], ['a'.repeat(300)]])(
    'rejects the malformed token %j',
    async (token) => {
      const h = makeHarness();
      await expect(recover(h.ctx, token)).rejects.toMatchObject({ code: 'not-found' });
    },
  );

  it('rejects a well-formed token that does not exist', async () => {
    const h = makeHarness();
    await expect(recover(h.ctx, h.ctx.token(32))).rejects.toMatchObject({ code: 'not-found' });
  });

  it('cannot regenerate for a user that does not exist', async () => {
    const h = makeHarness();
    await expect(regenerateRecovery(h.ctx, 'u_doesnotexistdoesnotexist')).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('owner setup', () => {
  it('creates the owner once', async () => {
    const h = makeHarness();
    await bootstrapOwner(h.ctx, 'Olivia');
    await expect(bootstrapOwner(h.ctx, 'Mallory')).rejects.toMatchObject({ code: 'conflict' });
    expect(await h.ctx.db.list('users')).toHaveLength(1);
  });

  it('lets only one of several simultaneous attempts succeed', async () => {
    const h = makeHarness();
    const results = await Promise.allSettled(
      ['A', 'B', 'C', 'D'].map((name) => bootstrapOwner(h.ctx, name)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(3);
    expect(await h.ctx.db.list('users')).toHaveLength(1);
    expect(await h.ctx.db.list('deviceTokens')).toHaveLength(1);
  });
});
