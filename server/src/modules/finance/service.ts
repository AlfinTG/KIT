import type { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../../db.js';
import { badRequest, notFound } from '../../lib/errors.js';
import {
  affordability,
  budgetSnapshot,
  periodBounds,
  safeToSpendMinor,
  spentMinor,
  type TxnLike,
} from './budget.js';
import { parseSpokenAmount, toMinor, type Currency } from './money.js';

export const DEFAULT_CATEGORIES = [
  { name: 'Food', colour: '#F97316', isEssential: true },
  { name: 'Transport', colour: '#3B82F6', isEssential: true },
  { name: 'Bills', colour: '#EF4444', isEssential: true },
  { name: 'Shopping', colour: '#A855F7', isEssential: false },
  { name: 'Health', colour: '#10B981', isEssential: true },
  { name: 'Entertainment', colour: '#EC4899', isEssential: false },
  { name: 'Study', colour: '#6366F1', isEssential: false },
  { name: 'Savings', colour: '#14B8A6', isEssential: false },
  { name: 'Other', colour: '#6B7280', isEssential: false },
];

/** Creates the default categories and a Cash account the first time finance is used. */
export async function ensureDefaults(userId: string): Promise<void> {
  const [accountCount, categoryCount] = await Promise.all([
    prisma.account.count({ where: { userId } }),
    prisma.financeCategory.count({ where: { userId } }),
  ]);

  if (categoryCount === 0) {
    await prisma.financeCategory.createMany({
      data: DEFAULT_CATEGORIES.map((c) => ({ userId, ...c })),
    });
  }
  if (accountCount === 0) {
    await prisma.account.create({ data: { userId, name: 'Cash', type: 'cash', currency: 'INR' } });
  }
}

export type ChangeSource = 'voice' | 'manual' | 'kit_proactive';

/** Who drove a change: an explicit caller, else the row's creator. */
function sourceFrom(createdBy: string | null | undefined, explicit?: ChangeSource): ChangeSource {
  if (explicit) return explicit;
  return createdBy === 'kit' ? 'voice' : 'manual';
}

export interface TxnInput {
  accountId: string;
  type: 'expense' | 'income' | 'transfer';
  amountMinor: number;
  currency?: Currency;
  occurredAtUtc: Date;
  categoryId?: string | null;
  merchant?: string | null;
  note?: string | null;
  transferAccountId?: string | null;
  linkedItemId?: string | null;
  createdBy?: 'kit' | 'user';
}

/**
 * Applies a transaction's effect on account balances. `sign` is +1 to apply and
 * -1 to reverse, which is what makes edits and voids exact inverses instead of
 * a second, subtly different calculation.
 */
function balanceDelta(input: {
  type: string;
  amountMinor: number;
  transferAccountId?: string | null;
}): { accountMinor: number; transferMinor: number } {
  if (input.amountMinor <= 0) throw badRequest('Amount must be greater than zero');
  switch (input.type) {
    case 'expense':
      return { accountMinor: -input.amountMinor, transferMinor: 0 };
    case 'income':
      return { accountMinor: input.amountMinor, transferMinor: 0 };
    case 'transfer':
      if (!input.transferAccountId) throw badRequest('A transfer needs a destination account');
      return { accountMinor: -input.amountMinor, transferMinor: input.amountMinor };
    default:
      throw badRequest(`Unknown transaction type: ${input.type}`);
  }
}

async function applyBalances(
  tx: Prisma.TransactionClient,
  input: Pick<TxnInput, 'accountId' | 'type' | 'amountMinor' | 'transferAccountId'>,
  sign: 1 | -1,
): Promise<void> {
  const { accountMinor, transferMinor } = balanceDelta(input);
  await tx.account.update({
    where: { id: input.accountId },
    data: { balanceMinor: { increment: sign * accountMinor } },
  });
  if (transferMinor !== 0 && input.transferAccountId) {
    await tx.account.update({
      where: { id: input.transferAccountId },
      data: { balanceMinor: { increment: sign * transferMinor } },
    });
  }
}

async function assertOwnedAccount(userId: string, accountId: string): Promise<void> {
  const account = await prisma.account.findFirst({ where: { id: accountId, userId }, select: { id: true } });
  if (!account) throw notFound('Account not found');
}

/** Fields persisted in a ChangeLog snapshot so the change can be reverted exactly. */
export interface TxnSnapshot {
  id: string;
  accountId: string;
  type: string;
  amountMinor: number;
  currency: string;
  occurredAtUtc: string | Date;
  categoryId: string | null;
  merchant: string | null;
  note: string | null;
  transferAccountId: string | null;
  linkedItemId: string | null;
}

export function snapshotOf(txn: TxnSnapshot): TxnSnapshot {
  return {
    id: txn.id,
    accountId: txn.accountId,
    type: txn.type,
    amountMinor: txn.amountMinor,
    currency: txn.currency,
    occurredAtUtc: txn.occurredAtUtc instanceof Date ? txn.occurredAtUtc.toISOString() : txn.occurredAtUtc,
    categoryId: txn.categoryId,
    merchant: txn.merchant,
    note: txn.note,
    transferAccountId: txn.transferAccountId,
    linkedItemId: txn.linkedItemId,
  };
}

/**
 * Finance entries share the ChangeLog so the Activity feed and Undo treat money
 * and schedule changes the same way. itemId stays null: these rows are not items.
 */
async function logFinanceChange(
  tx: Prisma.TransactionClient,
  userId: string,
  action: 'finance.create' | 'finance.update' | 'finance.void',
  before: TxnSnapshot | null,
  after: TxnSnapshot | null,
  source: ChangeSource,
): Promise<void> {
  await tx.changeLog.create({
    data: {
      userId,
      itemId: null,
      action,
      beforeJson: before ? JSON.stringify(before) : null,
      afterJson: after ? JSON.stringify(after) : null,
      source,
    },
  });
}

export async function createTransaction(userId: string, input: TxnInput, opts: { source?: ChangeSource } = {}) {
  await assertOwnedAccount(userId, input.accountId);
  if (input.transferAccountId) await assertOwnedAccount(userId, input.transferAccountId);
  balanceDelta(input);

  return prisma.$transaction(async (tx) => {
    const created = await tx.transaction.create({
      data: {
        userId,
        accountId: input.accountId,
        type: input.type,
        amountMinor: input.amountMinor,
        currency: input.currency ?? 'INR',
        occurredAtUtc: input.occurredAtUtc,
        categoryId: input.categoryId ?? null,
        merchant: input.merchant ?? null,
        note: input.note ?? null,
        transferAccountId: input.transferAccountId ?? null,
        linkedItemId: input.linkedItemId ?? null,
        createdBy: input.createdBy ?? 'user',
      },
    });
    await applyBalances(tx, input, 1);
    await logFinanceChange(tx, userId, 'finance.create', null, snapshotOf(created), sourceFrom(input.createdBy, opts.source));
    return created;
  });
}

/** Voids rather than deletes: the audit trail survives, the balance is restored. */
export async function voidTransaction(userId: string, id: string, opts: { silent?: boolean; source?: ChangeSource } = {}) {
  const existing = await prisma.transaction.findFirst({ where: { id, userId } });
  if (!existing) throw notFound('Transaction not found');
  if (existing.status === 'void') return existing;

  return prisma.$transaction(async (tx) => {
    await applyBalances(
      tx,
      {
        accountId: existing.accountId,
        type: existing.type as TxnInput['type'],
        amountMinor: existing.amountMinor,
        transferAccountId: existing.transferAccountId,
      },
      -1,
    );
    const voided = await tx.transaction.update({ where: { id }, data: { status: 'void' } });
    if (!opts.silent) await logFinanceChange(tx, userId, 'finance.void', snapshotOf(existing), snapshotOf(voided), sourceFrom(existing.createdBy, opts.source));
    return voided;
  });
}

/**
 * Re-applies a voided transaction. Used by undo only, so it deliberately does
 * not log a new change: the row being undone is the one the feed shows.
 */
export async function unvoidTransaction(userId: string, id: string) {
  const existing = await prisma.transaction.findFirst({ where: { id, userId } });
  if (!existing) throw notFound('Transaction not found');
  if (existing.status !== 'void') return existing;

  return prisma.$transaction(async (tx) => {
    await applyBalances(
      tx,
      {
        accountId: existing.accountId,
        type: existing.type as TxnInput['type'],
        amountMinor: existing.amountMinor,
        transferAccountId: existing.transferAccountId,
      },
      1,
    );
    return tx.transaction.update({ where: { id }, data: { status: 'posted' } });
  });
}

export async function updateTransaction(
  userId: string,
  id: string,
  patch: Partial<TxnInput>,
  opts: { silent?: boolean; source?: ChangeSource } = {},
) {
  const existing = await prisma.transaction.findFirst({ where: { id, userId } });
  if (!existing) throw notFound('Transaction not found');
  if (existing.status === 'void') throw badRequest('Cannot edit a voided transaction');
  if (patch.accountId) await assertOwnedAccount(userId, patch.accountId);
  if (patch.transferAccountId) await assertOwnedAccount(userId, patch.transferAccountId);

  const merged: TxnInput = {
    accountId: patch.accountId ?? existing.accountId,
    type: (patch.type ?? existing.type) as TxnInput['type'],
    amountMinor: patch.amountMinor ?? existing.amountMinor,
    currency: patch.currency ?? existing.currency,
    occurredAtUtc: patch.occurredAtUtc ?? existing.occurredAtUtc,
    categoryId: patch.categoryId !== undefined ? patch.categoryId : existing.categoryId,
    merchant: patch.merchant !== undefined ? patch.merchant : existing.merchant,
    note: patch.note !== undefined ? patch.note : existing.note,
    transferAccountId: patch.transferAccountId !== undefined ? patch.transferAccountId : existing.transferAccountId,
    linkedItemId: patch.linkedItemId !== undefined ? patch.linkedItemId : existing.linkedItemId,
  };

  return prisma.$transaction(async (tx) => {
    await applyBalances(
      tx,
      {
        accountId: existing.accountId,
        type: existing.type as TxnInput['type'],
        amountMinor: existing.amountMinor,
        transferAccountId: existing.transferAccountId,
      },
      -1,
    );
    await applyBalances(tx, merged, 1);
    const updated = await tx.transaction.update({
      where: { id },
      data: {
        accountId: merged.accountId,
        type: merged.type,
        amountMinor: merged.amountMinor,
        currency: merged.currency ?? 'INR',
        occurredAtUtc: merged.occurredAtUtc,
        categoryId: merged.categoryId ?? null,
        merchant: merged.merchant ?? null,
        note: merged.note ?? null,
        transferAccountId: merged.transferAccountId ?? null,
        linkedItemId: merged.linkedItemId ?? null,
        createdBy: patch.createdBy ?? existing.createdBy,
      },
    });
    if (!opts.silent) await logFinanceChange(tx, userId, 'finance.update', snapshotOf(existing), snapshotOf(updated), sourceFrom(patch.createdBy ?? existing.createdBy, opts.source));
    return updated;
  });
}

/**
 * Balance derived from posted transactions only. Opening balance is whatever the
 * account started with (zero today), then every posted row applies: expenses out,
 * income in, and a transfer hits both legs. Voided rows are excluded, which is
 * why a void and a recompute always agree.
 */
/** Net of posted transactions only — the opening balance is added separately. */
async function postedNet(userId: string, accountId: string): Promise<number> {
  const rows = await prisma.transaction.findMany({
    where: { userId, status: 'posted' },
    select: { type: true, amountMinor: true, accountId: true, transferAccountId: true },
  });

  let total = 0;
  for (const row of rows) {
    if (row.type === 'income' && row.accountId === accountId) total += row.amountMinor;
    else if (row.type === 'expense' && row.accountId === accountId) total -= row.amountMinor;
    else if (row.type === 'transfer') {
      if (row.accountId === accountId) total -= row.amountMinor;
      if (row.transferAccountId === accountId) total += row.amountMinor;
    }
  }
  return total;
}

export async function computeAccountBalance(userId: string, accountId: string): Promise<number> {
  const account = await prisma.account.findFirst({
    where: { id: accountId, userId },
    select: { openingBalanceMinor: true },
  });
  if (!account) throw notFound('Account not found');

  return account.openingBalanceMinor + (await postedNet(userId, accountId));
}

/**
 * Setting a balance of X records the opening balance that makes it true:
 * opening = X - posted net, so opening + posted transactions = X from then on.
 */
export async function setAccountBalance(
  userId: string,
  accountId: string,
  targetMinor: number,
): Promise<{ balanceMinor: number; openingBalanceMinor: number }> {
  const account = await prisma.account.findFirst({ where: { id: accountId, userId }, select: { id: true } });
  if (!account) throw notFound('Account not found');

  const opening = targetMinor - (await postedNet(userId, accountId));
  await prisma.account.update({
    where: { id: accountId },
    data: { openingBalanceMinor: opening, balanceMinor: targetMinor },
  });
  return { balanceMinor: targetMinor, openingBalanceMinor: opening };
}

/** One-off repair for accounts created before openingBalanceMinor existed. */
export async function backfillOpeningBalances(
  userId: string,
  opts: { correct?: boolean } = {},
): Promise<{ accounts: number; corrected: number }> {
  const accounts = await prisma.account.findMany({
    where: { userId },
    select: { id: true, balanceMinor: true, openingBalanceMinor: true },
  });

  let corrected = 0;
  for (const account of accounts) {
    const derived = account.balanceMinor - (await postedNet(userId, account.id));
    if (derived !== account.openingBalanceMinor) {
      corrected++;
      if (opts.correct) {
        await prisma.account.update({ where: { id: account.id }, data: { openingBalanceMinor: derived } });
      }
    }
  }
  return { accounts: accounts.length, corrected };
}

/**
 * Compares the incremented balance with the recomputed one. With `correct` it
 * writes the recomputed value back, so drift from a crashed write heals.
 */
export async function reconcileBalances(
  userId: string,
  opts: { correct?: boolean } = {},
): Promise<{ mismatches: { accountId: string; name: string; stored: number; computed: number }[]; corrected: number }> {
  const accounts = await prisma.account.findMany({ where: { userId }, select: { id: true, name: true, balanceMinor: true } });
  const mismatches: { accountId: string; name: string; stored: number; computed: number }[] = [];

  for (const account of accounts) {
    const computed = await computeAccountBalance(userId, account.id);
    if (computed !== account.balanceMinor) {
      mismatches.push({ accountId: account.id, name: account.name, stored: account.balanceMinor, computed });
      if (opts.correct) {
        await prisma.account.update({ where: { id: account.id }, data: { balanceMinor: computed } });
      }
    }
  }

  return { mismatches, corrected: opts.correct ? mismatches.length : 0 };
}

export async function listAccounts(userId: string) {
  await ensureDefaults(userId);
  const accounts = await prisma.account.findMany({ where: { userId, isActive: true }, orderBy: { createdAt: 'asc' } });
  const totalMinor = accounts.reduce((sum, a) => sum + a.balanceMinor, 0);
  return { accounts, totalMinor };
}

export async function listTransactions(
  userId: string,
  args: { from?: Date; to?: Date; categoryId?: string; accountId?: string; limit?: number } = {},
) {
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      status: 'posted',
      ...(args.categoryId ? { categoryId: args.categoryId } : {}),
      ...(args.accountId ? { accountId: args.accountId } : {}),
      ...(args.from || args.to
        ? {
            occurredAtUtc: {
              ...(args.from ? { gte: args.from } : {}),
              ...(args.to ? { lt: args.to } : {}),
            },
          }
        : {}),
    },
    orderBy: { occurredAtUtc: 'desc' },
    take: Math.min(args.limit ?? 100, 500),
    include: { category: true, account: true },
  });
  return { transactions: rows, count: rows.length };
}

/** The budget that governs a window: an explicit category budget wins over overall. */
export async function resolveBudget(userId: string, period: 'week' | 'month', categoryId?: string | null) {
  const now = DateTime.now().setZone(await zoneOf(userId));
  const bounds = periodBounds(period, now.toISODate() as string, now.zoneName as string);
  return prisma.budget.findFirst({
    where: {
      userId,
      period,
      scope: categoryId ? 'category' : 'overall',
      ...(categoryId ? { categoryId } : { categoryId: null }),
      startDate: { lte: bounds.endDate },
      endDate: { gte: bounds.startDate },
    },
    orderBy: { createdAt: 'desc' },
  });
}

async function zoneOf(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return user?.timezone ?? 'UTC';
}

export async function getBudgetStatus(userId: string, args: { period: 'week' | 'month'; categoryId?: string | null }) {
  const zone = await zoneOf(userId);
  const today = DateTime.now().setZone(zone).toISODate() as string;
  const budget = await resolveBudget(userId, args.period, args.categoryId);
  if (!budget) return { budget: null, status: null, period: args.period };

  const bounds = periodBounds(args.period, today, zone);
  const txns = await prisma.transaction.findMany({
    where: { userId, type: 'expense', status: 'posted' },
    select: { type: true, amountMinor: true, occurredAtUtc: true, categoryId: true, status: true },
  });

  const snapshot = budgetSnapshot({
    amountMinor: budget.amountMinor,
    alertThreshold: budget.alertThreshold,
    transactions: txns as TxnLike[],
    startUtc: bounds.startUtc,
    endUtc: bounds.endUtc,
    categoryId: budget.categoryId,
  });

  return { budget, status: snapshot, period: args.period, bounds };
}

export async function getSafeToSpend(userId: string, period: 'week' | 'month' = 'week') {
  const zone = await zoneOf(userId);
  const today = DateTime.now().setZone(zone).toISODate() as string;
  const { budget, status, bounds } = await getBudgetStatus(userId, { period });
  if (!budget || !status || !bounds) return { safeToSpendMinor: 0, reason: 'no_budget' as const };

  // Bills and recurring obligations still due this period are reserved up front.
  const upcoming = await prisma.transaction.findMany({
    where: {
      userId,
      type: 'expense',
      status: 'posted',
      recurringRule: { not: null },
      occurredAtUtc: { gte: new Date(), lt: bounds.endUtc },
    },
    select: { amountMinor: true },
  });
  const upcomingBillsMinor = upcoming.reduce((sum, t) => sum + t.amountMinor, 0);

  return {
    safeToSpendMinor: safeToSpendMinor({
      remainingMinor: status.remainingMinor,
      upcomingBillsMinor,
      todayISODate: today,
      periodEndISODate: bounds.endDate,
      zone,
    }),
    remainingMinor: status.remainingMinor,
    upcomingBillsMinor,
    periodEndDate: bounds.endDate,
  };
}

export async function checkAffordability(
  userId: string,
  args: { amountMinor: number; categoryId?: string | null; period?: 'week' | 'month' },
) {
  const period = args.period ?? 'month';
  const { budget, status } = await getBudgetStatus(userId, { period, categoryId: args.categoryId ?? null });
  if (!budget || !status) {
    return { verdict: 'unknown' as const, reason: 'No budget set for this period' };
  }
  const result = affordability({
    amountMinor: args.amountMinor,
    remainingMinor: status.remainingMinor,
    budgetAmountMinor: budget.amountMinor,
  });
  return { ...result, remainingMinor: status.remainingMinor, budgetAmountMinor: budget.amountMinor };
}

/** Spoken amounts arrive as major units ("450", "1.5k"); storage is always minor. */
export function amountFromSpeech(text: string): number {
  const spoken = parseSpokenAmount(text);
  if (!spoken) throw badRequest('I did not catch an amount. How much was it?');
  return spoken.minor;
}

export async function financeSummary(userId: string, period: 'week' | 'month') {
  const zone = await zoneOf(userId);
  const bounds = periodBounds(period, DateTime.now().setZone(zone).toISODate() as string, zone);
  const txns = await prisma.transaction.findMany({
    where: { userId, status: 'posted', occurredAtUtc: { gte: bounds.startUtc, lt: bounds.endUtc } },
    include: { category: true },
  });

  const spent = spentMinor(txns as TxnLike[], bounds.startUtc, bounds.endUtc);
  const byCategory = new Map<string, number>();
  for (const txn of txns) {
    if (txn.type !== 'expense') continue;
    const key = txn.category?.name ?? 'Uncategorised';
    byCategory.set(key, (byCategory.get(key) ?? 0) + txn.amountMinor);
  }
  const top = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  return {
    period,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    spentMinor: spent,
    topCategories: top.map(([name, amountMinor]) => ({ name, amountMinor })),
  };
}
