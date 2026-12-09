import type { ChangeLogDTO, ItemDTO } from '@kit/shared';
import { prisma } from '../../db.js';
import { notFound } from '../../lib/errors.js';
import { rescheduleReminders } from '../notifications/reminder-service.js';
import { undoFinanceChange } from '../finance/undo.js';

export interface RecordChangeArgs {
  userId: string;
  itemId: string | null;
  action: 'create' | 'update' | 'delete' | 'complete' | 'plan';
  before: ItemDTO | null;
  after: ItemDTO | null;
  source: 'voice' | 'manual' | 'kit_proactive' | 'system';
  batchId?: string;
}

export async function recordChange(args: RecordChangeArgs): Promise<{ id: string }> {
  return prisma.changeLog.create({
    data: {
      userId: args.userId,
      itemId: args.itemId,
      action: args.action,
      beforeJson: args.before ? JSON.stringify(args.before) : null,
      afterJson: args.after ? JSON.stringify(args.after) : null,
      source: args.source,
      batchId: args.batchId ?? null,
    },
    select: { id: true },
  });
}

export async function listChanges(userId: string, itemId?: string): Promise<ChangeLogDTO[]> {
  const rows = await prisma.changeLog.findMany({
    where: { userId, ...(itemId ? { itemId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    itemId: r.itemId,
    action: r.action as ChangeLogDTO['action'],
    beforeJson: r.beforeJson,
    afterJson: r.afterJson,
    source: r.source as ChangeLogDTO['source'],
    undone: r.undone,
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * Reverts the most recent not-yet-undone change.
 * - create  -> delete the created item
 * - update  -> restore the `before` snapshot
 * - delete  -> recreate the item from the `before` snapshot (same id)
 * - complete-> restore status `pending`
 */
export async function undoLastChange(userId: string): Promise<{ undone: ChangeLogDTO; message: string }> {
  const last = await prisma.changeLog.findFirst({
    where: { userId, undone: false },
    orderBy: { createdAt: 'desc' },
  });
  if (!last) throw notFound('There is nothing to undo');

  // Finance rows share the log but not the item snapshot shape.
  if (last.action.startsWith('finance.')) {
    const message = await undoFinanceChange(userId, last);
    const undone = await prisma.changeLog.update({ where: { id: last.id }, data: { undone: true } });
    return {
      undone: {
        id: undone.id,
        userId: undone.userId,
        itemId: undone.itemId,
        action: undone.action as ChangeLogDTO['action'],
        beforeJson: undone.beforeJson,
        afterJson: undone.afterJson,
        source: undone.source as ChangeLogDTO['source'],
        undone: undone.undone,
        createdAt: undone.createdAt.toISOString(),
      },
      message,
    };
  }

  const before = last.beforeJson ? (JSON.parse(last.beforeJson) as ItemDTO) : null;
  const after = last.afterJson ? (JSON.parse(last.afterJson) as ItemDTO) : null;

  await prisma.$transaction(async (tx) => {
    if ((last.action === 'create' || (last.action === 'plan' && !before)) && after) {
      await tx.item.deleteMany({ where: { id: after.id, userId } });
    } else if ((last.action === 'update' || last.action === 'plan') && before) {
      if (after) await restoreSnapshot(tx, before, after.id);
    } else if (last.action === 'delete' && before) {
      await recreateFromSnapshot(tx, before);
    } else if (last.action === 'complete' && before) {
      if (after) await tx.item.update({ where: { id: after.id }, data: { status: before.status } });
    }

    // A sync delete is an update plus a deletedAt stamp. Restoring the snapshot
    // brings the row back, but it stays invisible until the tombstone is cleared.
    if (after) {
      await tx.item.updateMany({ where: { id: after.id, userId }, data: { deletedAt: null } });
    }
    await tx.changeLog.update({ where: { id: last.id }, data: { undone: true } });
  });

  if (after && !(last.action === 'create' && after)) await rescheduleReminders(userId, after.id);

  const undone: ChangeLogDTO = {
    id: last.id,
    userId: last.userId,
    itemId: last.itemId,
    action: last.action as ChangeLogDTO['action'],
    beforeJson: last.beforeJson,
    afterJson: last.afterJson,
    source: last.source as ChangeLogDTO['source'],
    undone: true,
    createdAt: last.createdAt.toISOString(),
  };
  return { undone, message: describeUndo(last.action, before ?? after) };
}

function describeUndo(action: string, item: ItemDTO | null): string {
  const title = item?.title ?? 'that change';
  switch (action) {
    case 'create':
      return `Removed "${title}"`;
    case 'delete':
      return `Restored "${title}"`;
    default:
      return `Restored "${title}" to its previous state`;
  }
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function restoreSnapshot(tx: Tx, before: ItemDTO, id: string): Promise<void> {
  await tx.item.update({
    where: { id },
    data: {
      title: before.title,
      notes: before.notes,
      startUtc: before.startUtc ? new Date(before.startUtc) : null,
      endUtc: before.endUtc ? new Date(before.endUtc) : null,
      deadlineUtc: before.deadlineUtc ? new Date(before.deadlineUtc) : null,
      priority: before.priority,
      status: before.status,
      category: before.category,
      location: before.location,
      estimatedMinutes: before.estimatedMinutes,
      recurrenceRule: before.recurrenceRule,
    },
  });
  if (before.reminders) {
    await tx.reminder.deleteMany({ where: { itemId: id } });
    for (const r of before.reminders) {
      await tx.reminder.create({ data: { itemId: id, fireAtUtc: new Date(r.fireAtUtc), channel: r.channel } });
    }
  }
}

async function recreateFromSnapshot(tx: Tx, before: ItemDTO): Promise<void> {
  await tx.item.create({
    data: {
      id: before.id,
      userId: before.userId,
      type: before.type,
      title: before.title,
      notes: before.notes,
      startUtc: before.startUtc ? new Date(before.startUtc) : null,
      endUtc: before.endUtc ? new Date(before.endUtc) : null,
      allDay: before.allDay,
      deadlineUtc: before.deadlineUtc ? new Date(before.deadlineUtc) : null,
      estimatedMinutes: before.estimatedMinutes,
      priority: before.priority,
      status: before.status,
      category: before.category,
      location: before.location,
      recurrenceRule: before.recurrenceRule,
      createdBy: before.createdBy,
    },
  });
  for (const r of before.reminders ?? []) {
    await tx.reminder.create({ data: { itemId: before.id, fireAtUtc: new Date(r.fireAtUtc), channel: r.channel } });
  }
}
