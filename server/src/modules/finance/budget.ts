import { DateTime } from 'luxon';

/** A transaction as the budget math needs to see it — decoupled from Prisma. */
export interface TxnLike {
  type: string;
  amountMinor: number;
  occurredAtUtc: Date;
  categoryId?: string | null;
  status?: string;
}

export type BudgetPeriod = 'week' | 'month' | 'custom';

export interface PeriodBounds {
  startDate: string;
  endDate: string;
  /** Inclusive instant */
  startUtc: Date;
  /** Exclusive instant — half-open windows stop one day leaking into the next. */
  endUtc: Date;
}

/**
 * Resolves a calendar period to UTC instants using the user's zone. Budget
 * periods are wall-clock concepts ("this week"), so they must be bounded in
 * local time and only then converted — doing it in UTC shifts the boundary by
 * the UTC offset and moves transactions into the wrong week.
 */
export function periodBounds(
  period: BudgetPeriod,
  referenceISODate: string,
  zone: string,
  weekStartsOn: 1 | 0 | 6 = 1,
): PeriodBounds {
  const ref = DateTime.fromISO(referenceISODate, { zone }).startOf('day');
  if (!ref.isValid) throw new Error(`Invalid reference date: ${referenceISODate}`);

  let start: DateTime;
  let end: DateTime;

  if (period === 'week') {
    // Luxon's startOf('week') is ISO Monday. Rotate to the requested first day.
    const monday = ref.startOf('week');
    const offset = (monday.weekday - (weekStartsOn === 0 ? 7 : weekStartsOn) + 7) % 7;
    start = monday.minus({ days: offset });
    end = start.plus({ days: 7 });
  } else if (period === 'month') {
    start = ref.startOf('month');
    end = start.plus({ months: 1 });
  } else {
    start = ref;
    end = ref.plus({ days: 1 });
  }

  return {
    startDate: start.toISODate() as string,
    endDate: end.minus({ days: 1 }).toISODate() as string,
    startUtc: start.toUTC().toJSDate(),
    endUtc: end.toUTC().toJSDate(),
  };
}

/** Expenses in a half-open window. Transfers and voided rows never count. */
export function spentMinor(
  transactions: TxnLike[],
  startUtc: Date,
  endUtc: Date,
  categoryId?: string | null,
): number {
  let total = 0;
  for (const txn of transactions) {
    if (txn.type !== 'expense') continue;
    if (txn.status === 'void') continue;
    if (categoryId && txn.categoryId !== categoryId) continue;
    const at = txn.occurredAtUtc.getTime();
    if (at < startUtc.getTime() || at >= endUtc.getTime()) continue;
    total += txn.amountMinor;
  }
  return total;
}

export function incomeMinor(transactions: TxnLike[], startUtc: Date, endUtc: Date): number {
  let total = 0;
  for (const txn of transactions) {
    if (txn.type !== 'income' || txn.status === 'void') continue;
    const at = txn.occurredAtUtc.getTime();
    if (at < startUtc.getTime() || at >= endUtc.getTime()) continue;
    total += txn.amountMinor;
  }
  return total;
}

export interface BudgetSnapshot {
  amountMinor: number;
  spentMinor: number;
  remainingMinor: number;
  percentUsed: number;
  overBudget: boolean;
  thresholdCrossed: boolean;
}

export function budgetSnapshot(args: {
  amountMinor: number;
  alertThreshold?: number;
  transactions: TxnLike[];
  startUtc: Date;
  endUtc: Date;
  categoryId?: string | null;
  /** Unused budget carried from the previous period when rollover is on. */
  carryOverMinor?: number;
}): BudgetSnapshot {
  const amountMinor = args.amountMinor + (args.carryOverMinor ?? 0);
  const spent = spentMinor(args.transactions, args.startUtc, args.endUtc, args.categoryId);
  const remaining = amountMinor - spent;
  const percentUsed = amountMinor > 0 ? Math.round((spent / amountMinor) * 100) : spent > 0 ? 100 : 0;
  return {
    amountMinor,
    spentMinor: spent,
    remainingMinor: remaining,
    percentUsed,
    overBudget: remaining < 0,
    thresholdCrossed: percentUsed >= (args.alertThreshold ?? 75),
  };
}

/**
 * The number the user actually asks for: how much may I spend per day and
 * still land inside budget. Known upcoming bills are reserved first, because
 * telling someone they can spend money already committed to rent is wrong.
 */
export function safeToSpendMinor(args: {
  remainingMinor: number;
  upcomingBillsMinor?: number;
  todayISODate: string;
  periodEndISODate: string;
  zone: string;
}): number {
  const today = DateTime.fromISO(args.todayISODate, { zone: args.zone }).startOf('day');
  const end = DateTime.fromISO(args.periodEndISODate, { zone: args.zone }).startOf('day');
  if (!today.isValid || !end.isValid) return 0;

  const daysLeft = Math.max(1, Math.floor(end.diff(today, 'days').days) + 1);
  const spendable = args.remainingMinor - (args.upcomingBillsMinor ?? 0);
  return Math.max(0, Math.floor(spendable / daysLeft));
}

export type Affordability = 'green' | 'amber' | 'red';

/**
 * GREEN fits comfortably, AMBER fits but leaves under 20% of the budget,
 * RED does not fit. The agent reads the verdict and the numbers back; it never
 * performs this arithmetic itself.
 */
export function affordability(args: {
  amountMinor: number;
  remainingMinor: number;
  budgetAmountMinor: number;
}): { verdict: Affordability; remainderAfterMinor: number } {
  const remainderAfter = args.remainingMinor - args.amountMinor;
  if (args.amountMinor <= 0) return { verdict: 'red', remainderAfterMinor: args.remainingMinor };
  if (remainderAfter < 0) return { verdict: 'red', remainderAfterMinor: remainderAfter };

  const margin = args.budgetAmountMinor > 0 ? remainderAfter / args.budgetAmountMinor : 1;
  return { verdict: margin < 0.2 ? 'amber' : 'green', remainderAfterMinor: remainderAfter };
}

/** Applies rollover: what was left over in the previous window carries forward. */
export function rolloverCarry(
  previousAmountMinor: number,
  previousSpentMinor: number,
  enabled: boolean,
): number {
  if (!enabled) return 0;
  return Math.max(0, previousAmountMinor - previousSpentMinor);
}
