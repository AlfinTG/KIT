import { describe, expect, it } from 'vitest';
import {
  affordability,
  budgetSnapshot,
  periodBounds,
  rolloverCarry,
  safeToSpendMinor,
  spentMinor,
  type TxnLike,
} from '../src/modules/finance/budget.js';
import { formatMinor, parseSpokenAmount, toMinor } from '../src/modules/finance/money.js';

const txn = (over: Partial<TxnLike> & { amountMinor: number; occurredAtUtc: Date }): TxnLike => ({
  type: 'expense',
  status: 'posted',
  categoryId: 'food',
  ...over,
});

describe('money: minor-unit arithmetic', () => {
  it('converts decimals exactly, without binary float drift', () => {
    expect(toMinor('1200.50')).toBe(120050);
    expect(toMinor('0.1') + toMinor('0.2')).toBe(toMinor('0.3'));
    expect(toMinor('0.3')).toBe(30);
  });

  it('strips thousands separators from dictated amounts', () => {
    expect(toMinor('1,200')).toBe(120000);
    expect(toMinor('45,000')).toBe(4_500_000);
  });

  it('rounds half-up beyond the currency precision', () => {
    expect(toMinor('1.005')).toBe(101);
    expect(toMinor('1.004')).toBe(100);
  });

  it('handles negative amounts and zero-decimal currencies', () => {
    expect(toMinor('-250.25')).toBe(-25025);
    expect(toMinor('1500', 'JPY')).toBe(1500);
  });

  it('rejects non-numeric input instead of producing NaN', () => {
    expect(() => toMinor('about a thousand')).toThrow();
  });

  it('formats minor units back for display', () => {
    expect(formatMinor(120050, 'INR', 'en-IN')).toContain('1,200.50');
  });
});

describe('money: spoken amounts', () => {
  it('reads plain digits in a sentence', () => {
    expect(parseSpokenAmount('I spent 450 on groceries')?.minor).toBe(45000);
  });

  it('reads k as thousand', () => {
    expect(parseSpokenAmount('lunch was 1.5k')?.minor).toBe(150000);
    expect(parseSpokenAmount('2k on fuel')?.minor).toBe(200000);
  });

  it('reads "two and a half thousand"', () => {
    expect(parseSpokenAmount('paid two and a half thousand for rent')?.minor).toBe(250000);
  });

  it('reads word numbers', () => {
    expect(parseSpokenAmount('spent four hundred fifty')?.minor).toBe(45000);
    expect(parseSpokenAmount('received two thousand')?.minor).toBe(200000);
  });

  it('detects currency words and symbols', () => {
    expect(parseSpokenAmount('450 rupees')?.currency).toBe('INR');
    expect(parseSpokenAmount('20 bucks')?.currency).toBe('USD');
    expect(parseSpokenAmount('\u20b92k')?.minor).toBe(200000);
  });

  it('returns null when no amount was spoken, so Kit asks instead of guessing', () => {
    expect(parseSpokenAmount('I bought some groceries')).toBeNull();
  });
});

describe('budget: period boundaries', () => {
  it('bounds a week in the user zone, not in UTC', () => {
    const week = periodBounds('week', '2026-12-10', 'Asia/Kolkata');
    expect(week.startDate).toBe('2026-12-07');
    expect(week.endDate).toBe('2026-12-13');
    // Monday 00:00 IST is Sunday 18:30 UTC.
    expect(week.startUtc.toISOString()).toBe('2026-12-06T18:30:00.000Z');
  });

  it('bounds February correctly in a leap year', () => {
    const feb = periodBounds('month', '2024-02-15', 'UTC');
    expect(feb.startDate).toBe('2024-02-01');
    expect(feb.endDate).toBe('2024-02-29');
  });

  it('bounds a non-leap February', () => {
    const feb = periodBounds('month', '2026-02-10', 'UTC');
    expect(feb.endDate).toBe('2026-02-28');
  });

  it('produces a half-open window', () => {
    const month = periodBounds('month', '2026-03-15', 'UTC');
    expect(month.endUtc.getTime()).toBeGreaterThan(month.startUtc.getTime());
    expect(month.endUtc.toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });
});

describe('budget: spend aggregation', () => {
  const start = new Date('2026-12-07T00:00:00Z');
  const end = new Date('2026-12-14T00:00:00Z');

  it('sums only expenses inside the window', () => {
    const rows = [
      txn({ amountMinor: 50000, occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
      txn({ amountMinor: 25000, occurredAtUtc: new Date('2026-12-09T10:00:00Z') }),
      txn({ amountMinor: 99900, occurredAtUtc: new Date('2026-12-20T10:00:00Z') }),
    ];
    expect(spentMinor(rows, start, end)).toBe(75000);
  });

  it('excludes transfers — moving money is not spending it', () => {
    const rows = [
      txn({ amountMinor: 50000, occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
      txn({ type: 'transfer', amountMinor: 200000, occurredAtUtc: new Date('2026-12-08T11:00:00Z') }),
      txn({ type: 'income', amountMinor: 900000, occurredAtUtc: new Date('2026-12-08T12:00:00Z') }),
    ];
    expect(spentMinor(rows, start, end)).toBe(50000);
  });

  it('excludes voided rows', () => {
    const rows = [
      txn({ amountMinor: 50000, occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
      txn({ amountMinor: 70000, status: 'void', occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
    ];
    expect(spentMinor(rows, start, end)).toBe(50000);
  });

  it('filters by category', () => {
    const rows = [
      txn({ amountMinor: 50000, occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
      txn({ amountMinor: 30000, categoryId: 'transport', occurredAtUtc: new Date('2026-12-08T10:00:00Z') }),
    ];
    expect(spentMinor(rows, start, end, 'transport')).toBe(30000);
  });
});

describe('budget: snapshot', () => {
  const startUtc = new Date('2026-12-07T00:00:00Z');
  const endUtc = new Date('2026-12-14T00:00:00Z');
  const rows = [txn({ amountMinor: 400000, occurredAtUtc: new Date('2026-12-08T10:00:00Z') })];

  it('reports remaining and percent used', () => {
    const snap = budgetSnapshot({ amountMinor: 500000, transactions: rows, startUtc, endUtc });
    expect(snap.spentMinor).toBe(400000);
    expect(snap.remainingMinor).toBe(100000);
    expect(snap.percentUsed).toBe(80);
    expect(snap.overBudget).toBe(false);
  });

  it('flags crossing the alert threshold', () => {
    const snap = budgetSnapshot({ amountMinor: 500000, alertThreshold: 75, transactions: rows, startUtc, endUtc });
    expect(snap.thresholdCrossed).toBe(true);
  });

  it('flags an over-budget window', () => {
    const snap = budgetSnapshot({ amountMinor: 300000, transactions: rows, startUtc, endUtc });
    expect(snap.overBudget).toBe(true);
    expect(snap.remainingMinor).toBe(-100000);
  });

  it('adds rollover carry to the available amount', () => {
    const snap = budgetSnapshot({ amountMinor: 300000, carryOverMinor: 150000, transactions: rows, startUtc, endUtc });
    expect(snap.amountMinor).toBe(450000);
    expect(snap.remainingMinor).toBe(50000);
  });
});

describe('budget: safe to spend', () => {
  it('divides the remainder across the days left', () => {
    expect(
      safeToSpendMinor({
        remainingMinor: 500000,
        todayISODate: '2026-12-10',
        periodEndISODate: '2026-12-13',
        zone: 'Asia/Kolkata',
      }),
    ).toBe(125000);
  });

  it('reserves known upcoming bills first', () => {
    expect(
      safeToSpendMinor({
        remainingMinor: 500000,
        upcomingBillsMinor: 200000,
        todayISODate: '2026-12-10',
        periodEndISODate: '2026-12-13',
        zone: 'Asia/Kolkata',
      }),
    ).toBe(75000);
  });

  it('never returns a negative daily allowance', () => {
    expect(
      safeToSpendMinor({
        remainingMinor: 1000,
        upcomingBillsMinor: 90000,
        todayISODate: '2026-12-10',
        periodEndISODate: '2026-12-13',
        zone: 'UTC',
      }),
    ).toBe(0);
  });
});

describe('budget: affordability verdicts', () => {
  it('is green when it fits with room to spare', () => {
    expect(affordability({ amountMinor: 100000, remainingMinor: 500000, budgetAmountMinor: 500000 }).verdict).toBe('green');
  });

  it('is amber when it fits but leaves under 20%', () => {
    expect(affordability({ amountMinor: 450000, remainingMinor: 500000, budgetAmountMinor: 500000 }).verdict).toBe('amber');
  });

  it('is red when it does not fit', () => {
    const result = affordability({ amountMinor: 600000, remainingMinor: 500000, budgetAmountMinor: 500000 });
    expect(result.verdict).toBe('red');
    expect(result.remainderAfterMinor).toBe(-100000);
  });
});

describe('budget: rollover', () => {
  it('carries unused budget forward only when enabled', () => {
    expect(rolloverCarry(500000, 300000, true)).toBe(200000);
    expect(rolloverCarry(500000, 300000, false)).toBe(0);
  });

  it('never carries a negative balance', () => {
    expect(rolloverCarry(500000, 700000, true)).toBe(0);
  });
});
