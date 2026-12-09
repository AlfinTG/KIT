import type { FastifyInstance } from 'fastify';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { authenticate } from '../plugins/auth.js';
import { createItem, deleteItem, updateItem } from '../modules/items/service.js';
import { computeAccountBalance, createTransaction, updateTransaction, voidTransaction } from '../modules/finance/service.js';

/** A client clock further than this ahead of the server is not trusted. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

export interface SyncOp {
  opId: string;
  entity: 'item' | 'transaction';
  kind: 'upsert' | 'delete';
  id: string;
  updatedAt: string;
  payload?: Record<string, unknown>;
}

function requireOp(raw: unknown): SyncOp {
  const op = raw as Partial<SyncOp>;
  if (!op || typeof op.opId !== 'string' || !op.opId) throw badRequest('opId is required');
  if (op.entity !== 'item' && op.entity !== 'transaction') throw badRequest('entity must be item or transaction');
  if (op.kind !== 'upsert' && op.kind !== 'delete') throw badRequest('kind must be upsert or delete');
  if (typeof op.id !== 'string' || !op.id) throw badRequest('id is required');
  if (typeof op.updatedAt !== 'string') throw badRequest('updatedAt is required');
  return op as SyncOp;
}

/**
 * LWW is decided by the client's `updatedAt`, because only the client knows when
 * the user actually made the edit. The server therefore trusts that timestamp
 * only within a five-minute tolerance: anything further in the future is
 * rejected, so a device with a fast clock cannot pin an edit ahead of every
 * later change. The server still assigns the authoritative `syncSeq`, which is
 * what pull ordering uses.
 */
function assertClockSane(updatedAt: string): void {
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) throw badRequest(`Invalid updatedAt: ${updatedAt}`);
  if (at > Date.now() + CLOCK_TOLERANCE_MS) {
    throw badRequest('updatedAt is too far in the future; check this device\'s clock');
  }
}

/** Allocated inside the write so concurrent pushes serialize. */
async function nextSeq(userId: string): Promise<number> {
  const row = await prisma.syncCounter.upsert({
    where: { userId },
    create: { userId, seq: 1 },
    update: { seq: { increment: 1 } },
  });
  return row.seq;
}

async function applyOp(userId: string, op: SyncOp): Promise<Record<string, unknown>> {
  if (op.entity === 'item') {
    if (op.kind === 'delete') {
      // A sync delete is a tombstone, not a purge: the row survives with
      // deletedAt set so the delete can participate in LWW and be pulled.
      await updateItem(userId, op.id, { status: 'cancelled' }, 'manual');
      const seq = await nextSeq(userId);
      await prisma.item.update({ where: { id: op.id }, data: { syncSeq: seq, deletedAt: new Date() } });
      return { deleted: op.id, seq };
    }

    const payload = (op.payload ?? {}) as unknown as Parameters<typeof createItem>[1];

    // A row with this id may exist for someone else: never touch it, never copy over it.
    const globalRow = await prisma.item.findUnique({ where: { id: op.id }, select: { userId: true } });
    if (globalRow && globalRow.userId !== userId) {
      throw badRequest('That item belongs to another account');
    }

    const existing = await prisma.item.findFirst({
      where: { id: op.id, userId },
      select: { id: true, updatedAt: true },
    });

    // LWW: an op older than what the server already holds loses and writes nothing.
    if (existing && Date.parse(op.updatedAt) < existing.updatedAt.getTime()) {
      return { stale: true, id: existing.id };
    }

    const saved = existing
      ? await updateItem(userId, op.id, payload, 'manual')
      : await createItem(userId, payload, 'manual');

    // Keep the client's id so later ops in the queue address the same row.
    if (!existing && saved.id !== op.id) {
      await prisma.item.update({ where: { id: saved.id }, data: { id: op.id } });
      saved.id = op.id;
    }
    const seq = await nextSeq(userId);
    // syncSeq is sync metadata, not domain state: the service owns the row itself.
    await prisma.item.update({ where: { id: saved.id }, data: { syncSeq: seq } });
    return { id: saved.id, seq };
  }

  if (op.kind === 'delete') {
    await voidTransaction(userId, op.id, { source: 'manual' });
    const seq = await nextSeq(userId);
    await prisma.transaction
      .update({ where: { id: op.id }, data: { syncSeq: seq, deletedAt: new Date() } })
      .catch(() => undefined);
    return { voided: op.id, seq };
  }

  const payload = op.payload ?? {};

  const existingTxn = await prisma.transaction.findUnique({
    where: { id: op.id },
    select: { id: true, userId: true, status: true },
  });
  if (existingTxn && existingTxn.userId !== userId) {
    throw badRequest('That transaction belongs to another account');
  }
  // A void is terminal: a stale edit must never resurrect the transaction,
  // whatever its updatedAt says. The void wins by rule, not by timestamp.
  if (existingTxn?.status === 'void') {
    return { rejected: 'voided', id: existingTxn.id };
  }

  if (existingTxn) {
    const updated = await updateTransaction(userId, existingTxn.id, {
      amountMinor: Number(payload.amountMinor),
      categoryId: typeof payload.categoryId === 'string' ? payload.categoryId : null,
      merchant: typeof payload.merchant === 'string' ? payload.merchant : null,
      note: typeof payload.note === 'string' ? payload.note : null,
    });
    const editSeq = await nextSeq(userId);
    await prisma.transaction.update({ where: { id: updated.id }, data: { syncSeq: editSeq } });
    return { id: updated.id, seq: editSeq };
  }

  const created = await createTransaction(userId, {
    accountId: String(payload.accountId),
    type: payload.type as 'expense' | 'income' | 'transfer',
    amountMinor: Number(payload.amountMinor),
    currency: typeof payload.currency === 'string' ? payload.currency : 'INR',
    occurredAtUtc: payload.occurredAtUtc ? new Date(String(payload.occurredAtUtc)) : new Date(op.updatedAt),
    categoryId: typeof payload.categoryId === 'string' ? payload.categoryId : null,
    merchant: typeof payload.merchant === 'string' ? payload.merchant : null,
    note: typeof payload.note === 'string' ? payload.note : null,
    createdBy: 'user',
  });
  const seq = await nextSeq(userId);
  await prisma.transaction.update({ where: { id: created.id }, data: { syncSeq: seq } });
  return { id: created.id, seq };
}

export async function syncPushRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.post('/sync/push', async (req) => {
    const body = req.body as { ops?: unknown[] };
    if (!Array.isArray(body?.ops)) throw badRequest('ops must be an array');

    const results: { opId: string; replayed: boolean; result: unknown }[] = [];

    for (const raw of body.ops) {
      const op = requireOp(raw);
      assertClockSane(op.updatedAt);

      const seen = await prisma.processedOp.findUnique({
        where: { userId_opId: { userId: req.userId, opId: op.opId } },
      });
      if (seen) {
        results.push({ opId: op.opId, replayed: true, result: JSON.parse(seen.resultJson) });
        continue;
      }

      const result = await applyOp(req.userId, op);
      await prisma.processedOp.create({
        data: { userId: req.userId, opId: op.opId, resultJson: JSON.stringify(result) },
      });
      results.push({ opId: op.opId, replayed: false, result });
    }

    return { results };
  });

  app.get('/sync/pull', async (req) => {
    const { since } = req.query as { since?: string };
    const cursor = Number(since ?? 0);
    if (!Number.isFinite(cursor) || cursor < 0) throw badRequest('since must be a non-negative integer');

    const [items, transactions, accountRows] = await Promise.all([
      prisma.item.findMany({
        where: { userId: req.userId, syncSeq: { gt: cursor } },
        orderBy: { syncSeq: 'asc' },
      }),
      prisma.transaction.findMany({
        where: { userId: req.userId, syncSeq: { gt: cursor } },
        orderBy: { syncSeq: 'asc' },
      }),
      prisma.account.findMany({ where: { userId: req.userId }, select: { id: true } }),
    ]);

    // Recompute rather than trusting the incremented column: that is the sync source of truth.
    const balances = await Promise.all(
      accountRows.map(async (account) => ({
        id: account.id,
        balanceMinor: await computeAccountBalance(req.userId, account.id),
      })),
    );

    return {
      items,
      transactions,
      balances,
      // Tombstones ride along: deletedAt is non-null instead of the row vanishing.
      deleted: items.filter((i) => i.deletedAt !== null).map((i) => i.id),
      cursor: Math.max(
        cursor,
        items.at(-1)?.syncSeq ?? 0,
        transactions.at(-1)?.syncSeq ?? 0,
      ),
    };
  });
}
