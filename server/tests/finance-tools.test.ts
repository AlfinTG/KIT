import { afterEach, describe, expect, it } from 'vitest';
import { executeTool } from '../src/tools/executor.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

/**
 * These call the tool layer exactly as the agent loop does, so they cover the
 * wiring the LLM depends on: add_transaction, get_balances and the shared
 * undo_last_change entry point (which is how finance changes are reverted —
 * there is no finance-only undo tool by design).
 */

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

async function context() {
  const user = await createTestUser();
  created.push(user.id);
  return { userId: user.id, zone: user.timezone || 'UTC', conversationId: 'test', preview: false };
}

const call = (name: string, args: Record<string, unknown>) =>
  ({ name, arguments: args }) as unknown as Parameters<typeof executeTool>[1];

async function totalMinor(userId: string): Promise<number> {
  const accounts = await prisma.account.findMany({ where: { userId } });
  return accounts.reduce((sum, a) => sum + a.balanceMinor, 0);
}

describe('finance tools through the executor', () => {
  it('records an expense and reports the resulting balance', async () => {
    const ctx = await context();

    const add = await executeTool(ctx, call('add_transaction', { type: 'expense', amount: 450, merchant: 'Groceries' }));
    expect(add.error).toBeUndefined();

    const balances = await executeTool(ctx, call('get_balances', {}));
    expect(balances.error).toBeUndefined();
    expect((balances.data as { totalMinor: number }).totalMinor).toBe(-45000);
  });

  it('reads a zero balance before anything is spent', async () => {
    const ctx = await context();
    const balances = await executeTool(ctx, call('get_balances', {}));
    expect((balances.data as { totalMinor: number }).totalMinor).toBe(0);
  });

  it('reverts a spoken expense through the shared undo tool', async () => {
    const ctx = await context();
    await executeTool(ctx, call('add_transaction', { type: 'expense', amount: 450, merchant: 'Groceries' }));
    expect(await totalMinor(ctx.userId)).toBe(-45000);

    const undo = await executeTool(ctx, call('undo_last_change', {}));
    expect(undo.error).toBeUndefined();
    expect(await totalMinor(ctx.userId)).toBe(0);
  });

  it('returns an error the model can correct when no amount was spoken', async () => {
    const ctx = await context();
    const result = await executeTool(ctx, call('add_transaction', { type: 'expense' }));
    expect(result.error).toBeTruthy();
    expect(await totalMinor(ctx.userId)).toBe(0);
  });

  it('checks affordability against a budget set by voice', async () => {
    const ctx = await context();
    await executeTool(ctx, call('set_budget', { amount: 5000, period: 'month' }));

    const fits = await executeTool(ctx, call('check_affordability', { amount: 1200 }));
    expect(fits.error).toBeUndefined();
    expect(['green', 'amber']).toContain((fits.data as { verdict: string }).verdict);

    const tooMuch = await executeTool(ctx, call('check_affordability', { amount: 90000 }));
    expect((tooMuch.data as { verdict: string }).verdict).toBe('red');
  });

  it('records income as a positive balance', async () => {
    const ctx = await context();
    await executeTool(ctx, call('add_transaction', { type: 'income', amount: 50000, note: 'salary' }));
    expect(await totalMinor(ctx.userId)).toBe(5_000_000);
  });
});
