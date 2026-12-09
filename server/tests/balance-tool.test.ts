import { afterEach, describe, expect, it } from 'vitest';
import { executeTool } from '../src/tools/executor.js';
import { undoLastChange } from '../src/modules/changes/service.js';
import { computeAccountBalance } from '../src/modules/finance/service.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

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

describe('set_account_balance tool', () => {
  it('sets 25,000 and leaves 24,550 after a 450 expense', async () => {
    const ctx = await context();

    const set = await executeTool(ctx, call('set_account_balance', { balance: 25000 }));
    expect(set.error).toBeUndefined();

    const spend = await executeTool(ctx, call('add_transaction', { type: 'expense', amount: 450, merchant: 'Groceries' }));
    expect(spend.error).toBeUndefined();

    const account = await prisma.account.findFirstOrThrow({ where: { userId: ctx.userId } });
    expect(await computeAccountBalance(ctx.userId, account.id)).toBe(2455000);

    const balances = await executeTool(ctx, call('get_balances', {}));
    expect((balances.data as { totalMinor: number }).totalMinor).toBe(2455000);
  });

  it('writes a ChangeLog row that undo uses to restore the prior balance', async () => {
    const ctx = await context();
    const account = await prisma.account.findFirstOrThrow({ where: { userId: ctx.userId } }).catch(() => null);

    await executeTool(ctx, call('set_account_balance', { balance: 25000 }));
    const log = await prisma.changeLog.findFirst({
      where: { userId: ctx.userId, action: 'finance.balance' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log).not.toBeNull();

    const undo = await undoLastChange(ctx.userId);
    expect(undo.message).toMatch(/Restored the balance/i);

    const target = account ?? (await prisma.account.findFirstOrThrow({ where: { userId: ctx.userId } }));
    const after = await prisma.account.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.balanceMinor).toBe(target.balanceMinor);
  });
});
