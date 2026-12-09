import type { FastifyInstance } from 'fastify';
import { DateTime } from 'luxon';
import { badRequest } from '../../lib/errors.js';
import { prisma } from '../../db.js';
import { authenticate } from '../../plugins/auth.js';
import { periodBounds } from './budget.js';
import * as finance from './service.js';

const asPeriod = (value: unknown): 'week' | 'month' => (value === 'month' ? 'month' : 'week');

function asDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const dt = DateTime.fromISO(value, { setZone: true });
  if (!dt.isValid) throw badRequest(`Invalid date: ${value}`);
  return dt.toUTC().toJSDate();
}

function requireAmount(value: unknown): number {
  const amount = typeof value === 'string' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isInteger(amount)) {
    throw badRequest('amountMinor must be an integer number of minor units');
  }
  if (amount <= 0) throw badRequest('Amount must be greater than zero');
  return amount;
}

export async function financeRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/finance/accounts', async (req) => finance.listAccounts(req.userId));

  app.put('/finance/accounts/:id/balance', async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as Record<string, unknown>;
    const raw = typeof body.balanceMinor === 'string' ? Number(body.balanceMinor) : body.balanceMinor;
    // Zero is a legitimate balance, so this cannot reuse the >0 amount guard.
    if (typeof raw !== 'number' || !Number.isInteger(raw)) {
      throw badRequest('balanceMinor must be an integer number of minor units');
    }
    return finance.setAccountBalance(req.userId, id, raw);
  });

  app.get('/finance/categories', async (req) => {
    await finance.ensureDefaults(req.userId);
    const categories = await prisma.financeCategory.findMany({
      where: { userId: req.userId },
      orderBy: { name: 'asc' },
    });
    return { categories };
  });

  app.get('/finance/transactions', async (req) => {
    const query = req.query as Record<string, string | undefined>;
    return finance.listTransactions(req.userId, {
      from: asDate(query.from),
      to: asDate(query.to),
      categoryId: query.categoryId,
      accountId: query.accountId,
      limit: query.limit ? Number(query.limit) : undefined,
    });
  });

  app.post('/finance/transactions', async (req, reply) => {
    const body = req.body as Record<string, unknown>;
    const accountId = typeof body.accountId === 'string' ? body.accountId : undefined;
    if (!accountId) throw badRequest('accountId is required');
    const type = body.type;
    if (type !== 'expense' && type !== 'income' && type !== 'transfer') {
      throw badRequest('type must be expense, income or transfer');
    }
    const occurred = typeof body.occurredAtUtc === 'string' ? new Date(body.occurredAtUtc) : new Date();
    if (Number.isNaN(occurred.getTime())) throw badRequest('Invalid occurredAtUtc');

    const created = await finance.createTransaction(req.userId, {
      accountId,
      type,
      amountMinor: requireAmount(body.amountMinor),
      currency: typeof body.currency === 'string' ? body.currency : 'INR',
      occurredAtUtc: occurred,
      categoryId: typeof body.categoryId === 'string' ? body.categoryId : null,
      merchant: typeof body.merchant === 'string' ? body.merchant : null,
      note: typeof body.note === 'string' ? body.note : null,
      transferAccountId: typeof body.transferAccountId === 'string' ? body.transferAccountId : null,
      linkedItemId: typeof body.linkedItemId === 'string' ? body.linkedItemId : null,
      createdBy: 'user',
    });
    return reply.code(201).send(created);
  });

  app.patch('/finance/transactions/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as Record<string, unknown>;
    return finance.updateTransaction(req.userId, id, {
      ...(body.accountId ? { accountId: String(body.accountId) } : {}),
      ...(body.type ? { type: body.type as 'expense' | 'income' | 'transfer' } : {}),
      ...(body.amountMinor !== undefined ? { amountMinor: requireAmount(body.amountMinor) } : {}),
      ...(typeof body.occurredAtUtc === 'string' ? { occurredAtUtc: new Date(body.occurredAtUtc) } : {}),
      ...(body.categoryId !== undefined ? { categoryId: body.categoryId as string | null } : {}),
      ...(body.merchant !== undefined ? { merchant: body.merchant as string | null } : {}),
      ...(body.note !== undefined ? { note: body.note as string | null } : {}),
    }, { source: 'manual' });
  });

  app.delete('/finance/transactions/:id', async (req) => {
    const { id } = req.params as { id: string };
    return finance.voidTransaction(req.userId, id, { source: 'manual' });
  });

  app.get('/finance/budget', async (req) => {
    const query = req.query as Record<string, string | undefined>;
    return finance.getBudgetStatus(req.userId, {
      period: asPeriod(query.period),
      categoryId: query.categoryId ?? null,
    });
  });

  app.put('/finance/budget', async (req, reply) => {
    const body = req.body as Record<string, unknown>;
    const period = asPeriod(body.period);
    const scope = body.scope === 'category' ? 'category' : 'overall';
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId : null;
    if (scope === 'category' && !categoryId) throw badRequest('A category budget needs categoryId');

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { timezone: true },
    });
    const zone = user?.timezone ?? 'UTC';
    const bounds = periodBounds(period, DateTime.now().setZone(zone).toISODate() as string, zone);

    const existing = await prisma.budget.findFirst({
      where: { userId: req.userId, period, scope, categoryId },
      orderBy: { createdAt: 'desc' },
    });
    const data = {
      amountMinor: requireAmount(body.amountMinor),
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      rollover: body.rollover === true,
      alertThreshold: typeof body.alertThreshold === 'number' ? body.alertThreshold : 75,
    };

    const budget = existing
      ? await prisma.budget.update({ where: { id: existing.id }, data })
      : await prisma.budget.create({ data: { userId: req.userId, period, scope, categoryId, ...data } });

    return reply.code(existing ? 200 : 201).send(budget);
  });

  app.get('/finance/safe-to-spend', async (req) => {
    const query = req.query as Record<string, string | undefined>;
    return finance.getSafeToSpend(req.userId, asPeriod(query.period));
  });

  app.get('/finance/summary', async (req) => {
    const query = req.query as Record<string, string | undefined>;
    return finance.financeSummary(req.userId, asPeriod(query.period));
  });
}
