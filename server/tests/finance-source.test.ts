import { afterEach, describe, expect, it } from 'vitest';
import { listChanges } from '../src/modules/changes/service.js';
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

describe('finance: ChangeLog records the true source', () => {
  it('logs a manual create as manual', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, { accountId: cash.id, type: 'expense', amountMinor: 1000, occurredAtUtc: at });

    const [latest] = await listChanges(user.id);
    expect(latest?.action).toBe('finance.create');
    expect(latest?.source).toBe('manual');
  });

  it('logs a Kit create as voice', async () => {
    const { user, cash } = await setup();
    await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 1000,
      occurredAtUtc: at,
      createdBy: 'kit',
    });

    const [latest] = await listChanges(user.id);
    expect(latest?.source).toBe('voice');
  });

  it('honours an explicit proactive source', async () => {
    const { user, cash } = await setup();
    await createTransaction(
      user.id,
      { accountId: cash.id, type: 'expense', amountMinor: 1000, occurredAtUtc: at, createdBy: 'kit' },
      { source: 'kit_proactive' },
    );

    const [latest] = await listChanges(user.id);
    expect(latest?.source).toBe('kit_proactive');
  });

  it('logs a manual void as manual, not voice', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 2000,
      occurredAtUtc: at,
    });

    await voidTransaction(user.id, txn.id, { source: 'manual' });

    const [latest] = await listChanges(user.id);
    expect(latest?.action).toBe('finance.void');
    expect(latest?.source).toBe('manual');
  });

  it('falls back to the row creator when no source is given', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 2000,
      occurredAtUtc: at,
      createdBy: 'kit',
    });

    await voidTransaction(user.id, txn.id);

    const [latest] = await listChanges(user.id);
    expect(latest?.source).toBe('voice');
  });

  it('logs a manual edit of a Kit row as manual', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 5000,
      occurredAtUtc: at,
      createdBy: 'kit',
    });

    await updateTransaction(user.id, txn.id, { amountMinor: 4000 }, { source: 'manual' });

    const [latest] = await listChanges(user.id);
    expect(latest?.action).toBe('finance.update');
    expect(latest?.source).toBe('manual');
  });

  it('persists createdBy supplied on an update and logs accordingly', async () => {
    const { user, cash } = await setup();
    const txn = await createTransaction(user.id, {
      accountId: cash.id,
      type: 'expense',
      amountMinor: 5000,
      occurredAtUtc: at,
    });

    await updateTransaction(user.id, txn.id, { amountMinor: 4500, createdBy: 'kit' });

    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txn.id } });
    const [latest] = await listChanges(user.id);
    expect(row.createdBy).toBe('kit');
    expect(latest?.source).toBe('voice');
  });
});
