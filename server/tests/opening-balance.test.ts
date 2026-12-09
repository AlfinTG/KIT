import { afterEach, describe, expect, it } from 'vitest';
import {
  backfillOpeningBalances,
  computeAccountBalance,
  createTransaction,
  ensureDefaults,
  reconcileBalances,
  setAccountBalance,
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

const at = (iso: string) => new Date(iso);

describe('opening balance', () => {
  it('keeps opening + posted = the balance the user set', async () => {
    const { user, cash } = await setup();
    await setAccountBalance(user.id, cash.id, 2500000); // 25,000.00

    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 45000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    expect(await computeAccountBalance(user.id, cash.id)).toBe(2455000);

    const reconcile = await reconcileBalances(user.id);
    expect(reconcile.mismatches).toEqual([]);
  });

  it('setting the balance again after transactions yields the requested total', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 100000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });

    await setAccountBalance(user.id, cash.id, 3000000);

    expect(await computeAccountBalance(user.id, cash.id)).toBe(3000000);
    const stored = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(stored.balanceMinor).toBe(3000000);
    expect(stored.openingBalanceMinor).toBe(3100000);
  });

  it('backfills accounts created before the column existed', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 20000,
      occurredAtUtc: at('2026-12-09T10:00:00Z'),
    });
    // Legacy state: stored balance right, opening never set.
    await prisma.account.update({ where: { id: cash.id }, data: { balanceMinor: 500000, openingBalanceMinor: 0 } });

    const dry = await backfillOpeningBalances(user.id);
    expect(dry.corrected).toBe(1);

    const applied = await backfillOpeningBalances(user.id, { correct: true });
    expect(applied.corrected).toBe(1);

    const stored = await prisma.account.findUniqueOrThrow({ where: { id: cash.id } });
    expect(stored.openingBalanceMinor).toBe(520000);
    expect(await computeAccountBalance(user.id, cash.id)).toBe(500000);
  });
});
