import { afterEach, describe, expect, it } from 'vitest';
import {
  computeAccountBalance,
  createTransaction,
  ensureDefaults,
  reconcileBalances,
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

describe('balance recompute', () => {
  it('derives the balance from posted transactions', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, { accountId: cash.id, type: 'expense', amountMinor: 45000, occurredAtUtc: at });
    await createTransaction(user.id, { accountId: cash.id, type: 'income', amountMinor: 100000, occurredAtUtc: at });

    expect(await computeAccountBalance(user.id, cash.id)).toBe(55000);
  });

  it('handles both legs of a transfer', async () => {
    const { user, cash } = await setup();
    const bank = await prisma.account.create({ data: { userId: user.id, name: 'Bank', type: 'bank' } });

    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'transfer',
      amountMinor: 20000,
      transferAccountId: bank.id,
      occurredAtUtc: at,
    });

    expect(await computeAccountBalance(user.id, cash.id)).toBe(-20000);
    expect(await computeAccountBalance(user.id, bank.id)).toBe(20000);
  });

  it('excludes voided transactions', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 75000,
      occurredAtUtc: at,
    });
    await voidTransaction(user.id, txn.id, { source: 'manual' });

    expect(await computeAccountBalance(user.id, cash.id)).toBe(0);
  });
});

describe('reconcile', () => {
  it('detects a corrupted stored balance and corrects it', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, { accountId: cash.id, type: 'expense', amountMinor: 45000, occurredAtUtc: at });

    // Deliberate corruption of the incremented column.
    await prisma.account.update({ where: { id: cash.id }, data: { balanceMinor: 999999 } });

    const dryRun = await reconcileBalances(user.id);
    expect(dryRun.mismatches).toHaveLength(1);
    expect(dryRun.mismatches[0]?.stored).toBe(999999);
    expect(dryRun.mismatches[0]?.computed).toBe(-45000);
    expect(dryRun.corrected).toBe(0);

    const fixed = await reconcileBalances(user.id, { correct: true });
    expect(fixed.corrected).toBe(1);
    const stored = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(stored.balanceMinor).toBe(-45000);
  });

  it('reports nothing when the increment logic and recompute agree', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, { accountId: cash.id, type: 'income', amountMinor: 50000, occurredAtUtc: at });

    const result = await reconcileBalances(user.id);
    expect(result.mismatches).toEqual([]);
  });
});
