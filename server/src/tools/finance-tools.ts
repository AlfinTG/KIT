import { DateTime } from 'luxon';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';
import type { ToolDefinition } from '../providers/llm/types.js';
import * as finance from '../modules/finance/service.js';
import { parseSpokenAmount } from '../modules/finance/money.js';
import type { ToolContext, ToolOutcome } from './executor.js';

/**
 * Finance tools. All arithmetic happens here, in integer minor units — the model
 * reads numbers back and never computes a total, a balance or a percentage.
 * Logging money is additive and reversible, so it applies immediately rather
 * than going through the schedule's preview staging.
 */

const isoDatetime = {
  type: 'string',
  description: 'ISO 8601 datetime with offset. Convert relative speech ("yesterday") to an absolute instant.',
};

export const FINANCE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'add_transaction',
    description:
      'Record money spent, received, or moved between accounts. Use for "I spent 450 on groceries", "salary 50,000 came in", "move 2,000 to savings".',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['expense', 'income', 'transfer'] },
        amount: {
          type: 'number',
          description: 'Amount in major units as spoken: 450 means 450.00. Never convert to minor units yourself.',
        },
        category: { type: 'string', description: 'Category name such as Food, Transport, Bills, Shopping' },
        merchant: { type: 'string', description: 'Who was paid, or who paid' },
        note: { type: 'string' },
        occurred_at: isoDatetime,
        account: { type: 'string', description: 'Account name; omit for the default account' },
        to_account: { type: 'string', description: 'Destination account name, for a transfer' },
      },
      required: ['type', 'amount'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_balances',
    description: 'Read account balances and the total. Use for "how much do I have".',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'set_budget',
    description: 'Set or replace the overall or a per-category budget for a week or month.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Budget in major units' },
        period: { type: 'string', enum: ['week', 'month'] },
        category: { type: 'string', description: 'Omit for an overall budget' },
        rollover: { type: 'boolean', description: 'Carry unused budget into the next period' },
      },
      required: ['amount', 'period'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_account_balance',
    description:
      'Set an account balance to a known total, for example "my balance is 25,000". Records the opening balance so later transactions subtract from it.',
    parameters: {
      type: 'object',
      properties: {
        balance: { type: 'number', description: 'The total balance in major units' },
        account: { type: 'string', description: 'Account name; omit for the default account' },
      },
      required: ['balance'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_budget_status',
    description: 'Read spent, remaining and percent used for a budget window.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['week', 'month'] },
        category: { type: 'string' },
      },
      required: ['period'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_affordability',
    description:
      'Check whether an amount fits the remaining budget before committing to a plan or purchase. Returns green, amber or red with the numbers.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Amount in major units' },
        category: { type: 'string' },
        period: { type: 'string', enum: ['week', 'month'] },
      },
      required: ['amount'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_safe_to_spend',
    description: 'How much can be spent per day for the rest of the period and still stay inside budget.',
    parameters: {
      type: 'object',
      properties: { period: { type: 'string', enum: ['week', 'month'] } },
      additionalProperties: false,
    },
  },
  {
    name: 'finance_summary',
    description: 'Totals and top spending categories for a week or month. Use for "where did my money go".',
    parameters: {
      type: 'object',
      properties: { period: { type: 'string', enum: ['week', 'month'] } },
      required: ['period'],
      additionalProperties: false,
    },
  },
];

export const FINANCE_TOOL_NAMES = new Set(FINANCE_TOOL_DEFINITIONS.map((t) => t.name));

const asPeriod = (value: unknown): 'week' | 'month' => (value === 'month' ? 'month' : 'week');

/** Reads an amount in major units and converts once, at this boundary. */
function requireMinor(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100);
  }
  if (typeof value === 'string') {
    const spoken = parseSpokenAmount(value);
    if (spoken && spoken.minor > 0) return spoken.minor;
  }
  throw badRequest('I did not catch a clear amount. How much was it?');
}

async function resolveAccount(userId: string, name: unknown): Promise<{ id: string }> {
  await finance.ensureDefaults(userId);
  const accounts = await prisma.account.findMany({ where: { userId, isActive: true }, orderBy: { createdAt: 'asc' } });
  const wanted = typeof name === 'string' ? name.toLowerCase().trim() : '';
  const found = wanted ? accounts.find((a) => a.name.toLowerCase() === wanted) : accounts[0];
  const account = found ?? accounts[0];
  if (!account) throw badRequest('No account exists yet. What should I call your main account?');
  return { id: account.id };
}

async function resolveCategory(userId: string, name: unknown): Promise<string | null> {
  if (typeof name !== 'string' || name.trim() === '') return null;
  const match = await prisma.financeCategory.findFirst({
    where: { userId, name: { equals: name.trim() } },
  });
  return match?.id ?? null;
}

/** When the user did not name a period, answer from whichever budget exists. */
async function pickPeriod(userId: string, categoryId: string | null): Promise<'week' | 'month'> {
  const monthly = await finance.getBudgetStatus(userId, { period: 'month', categoryId });
  if (monthly.budget) return 'month';
  const weekly = await finance.getBudgetStatus(userId, { period: 'week', categoryId });
  return weekly.budget ? 'week' : 'month';
}

function parseInstant(value: unknown, zone: string): Date {
  if (typeof value === 'string' && value !== '') {
    const dt = DateTime.fromISO(value, { setZone: true });
    if (dt.isValid) return dt.toUTC().toJSDate();
  }
  return new Date();
}

export async function runFinanceTool(
  ctx: ToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  switch (name) {
    case 'add_transaction': {
      const type = args.type;
      if (type !== 'expense' && type !== 'income' && type !== 'transfer') {
        throw badRequest('type must be expense, income or transfer');
      }
      const account = await resolveAccount(ctx.userId, args.account);
      const toAccount = type === 'transfer' ? await resolveAccount(ctx.userId, args.to_account) : null;
      const amountMinor = requireMinor(args.amount);

      const created = await finance.createTransaction(ctx.userId, {
        accountId: account.id,
        type,
        amountMinor,
        currency: 'INR',
        occurredAtUtc: parseInstant(args.occurred_at, ctx.zone),
        categoryId: await resolveCategory(ctx.userId, args.category),
        merchant: typeof args.merchant === 'string' ? args.merchant : null,
        note: typeof args.note === 'string' ? args.note : null,
        transferAccountId: toAccount?.id ?? null,
        createdBy: 'kit',
      });

      return {
        data: { id: created.id, type, amountMinor, currency: created.currency, occurredAtUtc: created.occurredAtUtc },
        summary: `Recorded ${(amountMinor / 100).toFixed(2)} ${type}`,
      };
    }

    case 'get_balances': {
      const { accounts, totalMinor } = await finance.listAccounts(ctx.userId);
      return {
        data: {
          totalMinor,
          accounts: accounts.map((a) => ({ name: a.name, type: a.type, balanceMinor: a.balanceMinor })),
        },
      };
    }

    case 'set_budget': {
      const period = asPeriod(args.period);
      const amountMinor = requireMinor(args.amount);
      const categoryId = await resolveCategory(ctx.userId, args.category);
      const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { timezone: true } });
      const zone = user?.timezone ?? ctx.zone;
      const { periodBounds } = await import('../modules/finance/budget.js');
      const bounds = periodBounds(period, DateTime.now().setZone(zone).toISODate() as string, zone);
      const scope = categoryId ? 'category' : 'overall';

      const existing = await prisma.budget.findFirst({
        where: { userId: ctx.userId, period, scope, categoryId },
        orderBy: { createdAt: 'desc' },
      });
      const data = {
        amountMinor,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        rollover: args.rollover === true,
      };
      const budget = existing
        ? await prisma.budget.update({ where: { id: existing.id }, data })
        : await prisma.budget.create({ data: { userId: ctx.userId, period, scope, categoryId, ...data } });

      return { data: budget, summary: `Budget set to ${(amountMinor / 100).toFixed(2)} for this ${period}` };
    }

    case 'set_account_balance': {
      const targetMinor = requireMinor(args.balance);
      const account = await resolveAccount(ctx.userId, args.account);
      const before = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
      const after = await finance.setAccountBalance(ctx.userId, account.id, targetMinor);

      // Logged like any other money change so the Activity feed can undo it.
      await prisma.changeLog.create({
        data: {
          userId: ctx.userId,
          itemId: null,
          action: 'finance.balance',
          beforeJson: JSON.stringify({
            accountId: before.id,
            balanceMinor: before.balanceMinor,
            openingBalanceMinor: before.openingBalanceMinor,
          }),
          afterJson: JSON.stringify({ accountId: before.id, ...after }),
          source: 'voice',
        },
      });

      return { data: { ...after, account: before.name }, summary: `Balance set to ${(targetMinor / 100).toFixed(2)}` };
    }

    case 'get_budget_status': {
      const status = await finance.getBudgetStatus(ctx.userId, {
        period: asPeriod(args.period),
        categoryId: await resolveCategory(ctx.userId, args.category),
      });
      return { data: status };
    }

    case 'check_affordability': {
      const amountMinor = requireMinor(args.amount);
      const categoryId = await resolveCategory(ctx.userId, args.category);
      const period = args.period ? asPeriod(args.period) : await pickPeriod(ctx.userId, categoryId);
      const result = await finance.checkAffordability(ctx.userId, { amountMinor, categoryId, period });
      return { data: { ...result, amountMinor, period } };
    }

    case 'get_safe_to_spend':
      return { data: await finance.getSafeToSpend(ctx.userId, asPeriod(args.period)) };

    case 'finance_summary':
      return { data: await finance.financeSummary(ctx.userId, asPeriod(args.period)) };

    default:
      return { data: null, error: `Unknown finance tool "${name}".` };
  }
}
