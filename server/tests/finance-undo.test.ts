import { afterEach, describe, expect, it } from 'vitest';
import { listChanges, undoLastChange } from '../src/modules/changes/service.js';
import {
  createTransaction,
  ensureDefaults,
  updateTransaction,
  voidTransaction,
} from '../src/modules/finance/service.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

async function setup() {
  const user = await createTestUser();
  created.push(user.id);
  await ensureDefaults(user.id);
  const cash = await prisma.account.findFirstOrThrow({ where: { userId: user.id } });
  return { user, cash };
}

const at = new Date('2026-12-09T10:00:00Z');

describe('finance: undo restores balances exactly', () => {
  it('writes a finance entry the Activity feed can read', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 45000,
      occurredAtUtc: at,
    });

    const changes = await listChanges(user.id);
    expect(changes[0]?.action).toBe('finance.create');
    expect(changes[0]?.itemId).toBeNull();
  });

  it('undoes a logged expense by voiding it and restoring the balance', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 45000,
      occurredAtUtc: at,
    });

    const result = await undoLastChange(user.id);

    expect(result.message).toContain('Removed');
    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(account.balanceMinor).toBe(0);
  });

  it('undoes a void by restoring the transaction and its balance effect', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 60000,
      occurredAtUtc: at,
    });
    await voidTransaction(user.id, txn.id);

    expect((await prisma.account.findUniqueOrThrow({ where: { id: cash.id } })).balanceMinor).toBe(0);

    const result = await undoLastChange(user.id);

    expect(result.message).toContain('Restored');
    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txn.id } });
    expect(account.balanceMinor).toBe(-60000);
    expect(row.status).toBe('posted');
  });

  it('undoes an amount edit back to the previous amount', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 50000,
      occurredAtUtc: at,
    });
    await updateTransaction(user.id, txn.id, { amountMinor: 20000 });

    expect((await prisma.account.findUniqueOrThrow({ where: { id: cash.id } })).balanceMinor).toBe(-20000);

    await undoLastChange(user.id);

    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txn.id } });
    expect(row.amountMinor).toBe(50000);
    expect(account.balanceMinor).toBe(-50000);
  });

  it('marks the finance entry undone so it is not applied twice', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 30000,
      occurredAtUtc: at,
    });

    await undoLastChange(user.id);
    await expect(undoLastChange(user.id)).rejects.toThrow(/nothing to undo/i);

    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(account.balanceMinor).toBe(0);
  });
});
