import { DateTime } from 'luxon';
import { afterEach, describe, expect, it } from 'vitest';
import { periodBounds } from '../src/modules/finance/budget.js';
import {
  createTransaction,
  ensureDefaults,
  getBudgetStatus,
  listAccounts,
  updateTransaction,
  voidTransaction,
} from '../src/modules/finance/service.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

async function setup() {
  const u = await createTestUser();
  created.push(u.id);
  await ensureDefaults(u.id);
  const accounts = await prisma.account.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'asc' } });
  const cash = accounts[0];
  if (!cash) throw new Error('default account was not created');
  return { user: u, cash, accounts };
}

const at = (iso: string) => new Date(iso);

describe('finance: balances track transactions exactly', () => {
  it('creates default categories and a cash account once', async () => {
    const { user } = await setup();
    await ensureDefaults(user.id);
    expect(await prisma.financeCategory.count({ where: { userId: user.id } })).toBe(9);
    expect(await prisma.account.count({ where: { userId: user.id } })).toBe(1);
  });

  it('deducts an expense from the account', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 45000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    const after = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(after.balanceMinor).toBe(-45000);
  });

  it('adds income to the account', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'income',
      amountMinor: 50_000_00,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    const after = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(after.balanceMinor).toBe(5_000_000);
  });

  it('moves money between accounts on a transfer, changing the total not at all', async () => {
    const { user, cash } = await setup();
    const bank = await prisma.account.create({ data: { userId: user.id, name: 'Bank', type: 'bank' } });

    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'transfer',
      amountMinor: 20000,
      transferAccountId: bank.id,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    const [cashAfter, bankAfter] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: cash.id } }),
      prisma.account.findUniqueOrThrow({ where: { id: bank.id } }),
    ]);
    expect(cashAfter.balanceMinor).toBe(-20000);
    expect(bankAfter.balanceMinor).toBe(20000);
    expect(cashAfter.balanceMinor + bankAfter.balanceMinor).toBe(0);

    const { totalMinor } = await listAccounts(user.id);
    expect(totalMinor).toBe(0);
  });

  it('sends an expense balance negative rather than refusing it', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 100000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });
    const after = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(after.balanceMinor).toBe(-100000);
  });

  it('rejects a zero or negative amount', async () => {
    const { user, cash } = await setup();
    await expect(
      createTransaction(user.id, {
        accountId: cash.id,
        type: 'expense',
        amountMinor: 0,
        occurredAtUtc: at('2026-12-09T10:00:00Z'),
      }),
    ).rejects.toThrow(/greater than zero/);
  });

  it('rejects an account that belongs to someone else', async () => {
    const a = await setup();
    const b = await setup();
    await expect(
      createTransaction(a.user.id, {
        accountId: b.cash.id,
        type: 'expense',
        amountMinor: 100,
        occurredAtUtc: at('2026-12-09T10:00:00Z'),
      }),
    ).rejects.toThrow(/Account not found/);
  });
});

describe('finance: edits and voids are exact inverses', () => {
  it('reverses the old effect before applying the new one on edit', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 50000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    await updateTransaction(user.id, txn.id, { amountMinor: 20000 });

    const after = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(after.balanceMinor).toBe(-20000);
  });

  it('restores the balance when a transaction is voided', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 75000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    await voidTransaction(user.id, txn.id);

    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txn.id } });
    expect(account.balanceMinor).toBe(0);
    expect(row.status).toBe('void');
  });

  it('does not double-refund a transaction voided twice', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 30000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    await voidTransaction(user.id, txn.id);
    await voidTransaction(user.id, txn.id);

    const account = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(account.balanceMinor).toBe(0);
  });

  it('refuses to edit a voided transaction', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 30000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });
    await voidTransaction(user.id, txn.id);

    await expect(updateTransaction(user.id, txn.id, { amountMinor: 1000 })).rejects.toThrow(/voided/);
  });

  it('reverses both legs when an edited transaction changes account', async () => {
    const { user, cash } = await setup();
    const bank = await prisma.account.create({ data: { userId: user.id, name: 'Bank', type: 'bank' } });
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 40000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    await updateTransaction(user.id, txn.id, { accountId: bank.id });

    const [cashAfter, bankAfter] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: cash.id } }),
      prisma.account.findUniqueOrThrow({ where: { id: bank.id } }),
    ]);
    expect(cashAfter.balanceMinor).toBe(0);
    expect(bankAfter.balanceMinor).toBe(-40000);
  });
});

describe('finance: budget status reads real rows', () => {
  it('reports spend against the current week budget', async () => {
    const { user, cash } = await setup();
    const zone = user.timezone || 'UTC';
    const bounds = periodBounds('week', DateTime.now().setZone(zone).toISODate() as string, zone);

    await prisma.budget.create({
      data: {
        userId: user.id,
        scope: 'overall',
        amountMinor: 500000,
        period: 'week',
        startDate: bounds.startDate,
        endDate: bounds.endDate,
      },
    });

    const midday = new Date(bounds.startUtc.getTime() + 12 * 3600_000);
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 125000,
      occurredAtUtc: midday,
    });

    const { status } = await getBudgetStatus(user.id, { period: 'week' });
    expect(status?.spentMinor).toBe(125000);
    expect(status?.remainingMinor).toBe(375000);
    expect(status?.overBudget).toBe(false);
  });

  it('returns a null status when no budget is set, instead of inventing one', async () => {
    const { user } = await setup();
    const { budget, status } = await getBudgetStatus(user.id, { period: 'week' });
    expect(budget).toBeNull();
    expect(status).toBeNull();
  });
});
