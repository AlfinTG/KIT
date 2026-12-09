import type { z } from 'zod';
import type { itemCreateSchema, itemUpdateSchema, ReminderDTO, ItemDTO } from '@kit/shared';
import type { Item, Reminder } from '@prisma/client';
import { prisma } from '../../db.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { recordChange } from '../changes/service.js';
import { rescheduleReminders } from '../notifications/reminder-service.js';

type ItemWithReminders = Item & { reminders: Reminder[] };

export function toItemDTO(item: ItemWithReminders): ItemDTO {
  return {
    id: item.id,
    userId: item.userId,
    type: item.type as ItemDTO['type'],
    title: item.title,
    notes: item.notes,
    startUtc: item.startUtc?.toISOString() ?? null,
    endUtc: item.endUtc?.toISOString() ?? null,
    allDay: item.allDay,
    deadlineUtc: item.deadlineUtc?.toISOString() ?? null,
    estimatedMinutes: item.estimatedMinutes,
    priority: item.priority as ItemDTO['priority'],
    status: item.status as ItemDTO['status'],
    category: item.category,
    location: item.location,
    recurrenceRule: item.recurrenceRule,
    parentRecurringId: item.parentRecurringId,
    exdate: item.exdate,
    createdBy: item.createdBy as ItemDTO['createdBy'],
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    reminders: item.reminders.map(
      (r): ReminderDTO => ({
        id: r.id,
        itemId: r.itemId,
        fireAtUtc: r.fireAtUtc.toISOString(),
        channel: r.channel as ReminderDTO['channel'],
        delivered: r.delivered,
        localNotificationId: r.localNotificationId,
      }),
    ),
  };
}

/**
 * Reminders may only fire before the item's start (or deadline for tasks).
 * Anything later is meaningless, so we reject it with a clear message.
 */
export function validateReminderTimes(
  reminders: { fireAtUtc: string }[],
  anchor: Date | null,
): void {
  if (!anchor) return;
  for (const r of reminders) {
    if (Date.parse(r.fireAtUtc) > anchor.getTime() + 60_000) {
      throw badRequest('A reminder cannot fire after the item starts');
    }
  }
}

export async function listItems(
  userId: string,
  filter: { from?: string; to?: string; type?: string; status?: string },
): Promise<ItemDTO[]> {
  const items = await prisma.item.findMany({
    where: {
      userId,
      // Tombstoned rows are deleted from the user's point of view.
      deletedAt: null,
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.from || filter.to
        ? {
            OR: [
              { startUtc: { gte: filter.from ? new Date(filter.from) : undefined, lte: filter.to ? new Date(filter.to) : undefined } },
              { deadlineUtc: { gte: filter.from ? new Date(filter.from) : undefined, lte: filter.to ? new Date(filter.to) : undefined } },
            ],
          }
        : {}),
    },
    include: { reminders: true },
    orderBy: [{ startUtc: 'asc' }, { deadlineUtc: 'asc' }, { createdAt: 'asc' }],
  });
  return items.map(toItemDTO);
}

export async function getItem(userId: string, id: string): Promise<ItemDTO> {
  const item = await prisma.item.findFirst({ where: { id, userId }, include: { reminders: true } });
  if (!item) throw notFound('Item not found');
  return toItemDTO(item);
}

export async function createItem(
  userId: string,
  input: z.infer<typeof itemCreateSchema>,
  source: 'voice' | 'manual' | 'kit_proactive',
): Promise<ItemDTO> {
  const anchor = input.startUtc ? new Date(input.startUtc) : input.deadlineUtc ? new Date(input.deadlineUtc) : null;
  validateReminderTimes(input.reminders ?? [], anchor);

  const item = await prisma.item.create({
    data: {
      userId,
      type: input.type,
      title: input.title,
      notes: input.notes ?? null,
      startUtc: input.startUtc ? new Date(input.startUtc) : null,
      endUtc: input.endUtc ? new Date(input.endUtc) : null,
      allDay: input.allDay ?? false,
      deadlineUtc: input.deadlineUtc ? new Date(input.deadlineUtc) : null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      priority: input.priority ?? 'medium',
      status: input.status ?? 'pending',
      category: input.category ?? null,
      location: input.location ?? null,
      recurrenceRule: input.recurrenceRule ?? null,
      createdBy: input.createdBy ?? 'user',
      reminders: { create: (input.reminders ?? []).map((r) => ({ fireAtUtc: new Date(r.fireAtUtc), channel: r.channel })) },
    },
    include: { reminders: true },
  });

  await recordChange({ userId, itemId: item.id, action: 'create', before: null, after: toItemDTO(item), source });
  return toItemDTO(item);
}

export async function updateItem(
  userId: string,
  id: string,
  input: z.infer<typeof itemUpdateSchema>,
  source: 'voice' | 'manual' | 'kit_proactive',
): Promise<ItemDTO> {
  const existing = await prisma.item.findFirst({ where: { id, userId }, include: { reminders: true } });
  if (!existing) throw notFound('Item not found');

  const nextStart = input.startUtc !== undefined ? (input.startUtc ? new Date(input.startUtc) : null) : existing.startUtc;
  let nextEnd = input.endUtc !== undefined ? (input.endUtc ? new Date(input.endUtc) : null) : existing.endUtc;
  // Moving only the start of a block carries the end with it, keeping the duration.
  if (
    input.endUtc === undefined &&
    input.startUtc !== undefined &&
    nextStart &&
    existing.startUtc &&
    existing.endUtc
  ) {
    nextEnd = new Date(nextStart.getTime() + (existing.endUtc.getTime() - existing.startUtc.getTime()));
  }
  if (nextStart && nextEnd && nextEnd <= nextStart) throw badRequest('End time must be after start time');

  const nextDeadline =
    input.deadlineUtc !== undefined ? (input.deadlineUtc ? new Date(input.deadlineUtc) : null) : existing.deadlineUtc;
  const oldAnchor = existing.startUtc ?? existing.deadlineUtc;
  const newAnchor = nextStart ?? nextDeadline;
  // When the item moves and the user did not re-state reminders, the reminders must
  // travel with it. Otherwise a "move my 3pm to 5pm" leaves the alert at 2:45.
  const shiftMs = oldAnchor && newAnchor ? newAnchor.getTime() - oldAnchor.getTime() : 0;

  if (input.reminders) {
    validateReminderTimes(input.reminders, nextStart ?? existing.deadlineUtc ?? null);
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (input.reminders) {
      await tx.reminder.deleteMany({ where: { itemId: id } });
    }
    const row = await tx.item.update({
      where: { id },
      data: {
        title: input.title,
        notes: input.notes,
        startUtc: input.startUtc !== undefined ? (input.startUtc ? new Date(input.startUtc) : null) : undefined,
        endUtc: input.endUtc !== undefined ? (input.endUtc ? new Date(input.endUtc) : null) : undefined,
        allDay: input.allDay,
        deadlineUtc: input.deadlineUtc !== undefined ? (input.deadlineUtc ? new Date(input.deadlineUtc) : null) : undefined,
        estimatedMinutes: input.estimatedMinutes,
        priority: input.priority,
        status: input.status,
        category: input.category,
        location: input.location,
        recurrenceRule: input.recurrenceRule,
        ...(input.reminders
          ? { reminders: { create: input.reminders.map((r) => ({ fireAtUtc: new Date(r.fireAtUtc), channel: r.channel })) } }
          : {}),
      },
      include: { reminders: true },
    });

    if (shiftMs !== 0 && !input.reminders) {
      const pending = await tx.reminder.findMany({ where: { itemId: id, delivered: false } });
      for (const r of pending) {
        await tx.reminder.update({
          where: { id: r.id },
          data: { fireAtUtc: new Date(r.fireAtUtc.getTime() + shiftMs) },
        });
      }
    }
    return row;
  });

  // Any time the item moved or its reminders changed, re-derive notification schedules.
  await rescheduleReminders(userId, id);
  const fresh = await prisma.item.findUniqueOrThrow({ where: { id }, include: { reminders: true } });
  await recordChange({ userId, itemId: id, action: 'update', before: toItemDTO(existing), after: toItemDTO(fresh), source });
  void updated;
  return toItemDTO(fresh);
}

export async function setStatus(
  userId: string,
  id: string,
  status: 'pending' | 'done' | 'cancelled',
  source: 'voice' | 'manual' | 'kit_proactive',
): Promise<ItemDTO> {
  const existing = await prisma.item.findFirst({ where: { id, userId }, include: { reminders: true } });
  if (!existing) throw notFound('Item not found');
  await prisma.item.update({ where: { id }, data: { status } });
  if (status !== 'pending') await rescheduleReminders(userId, id);
  const fresh = await prisma.item.findUniqueOrThrow({ where: { id }, include: { reminders: true } });
  await recordChange({
    userId,
    itemId: id,
    action: status === 'done' ? 'complete' : 'update',
    before: toItemDTO(existing),
    after: toItemDTO(fresh),
    source,
  });
  return toItemDTO(fresh);
}

export async function deleteItem(
  userId: string,
  id: string,
  scope: 'this' | 'this_and_future' | 'all' = 'all',
  source: 'voice' | 'manual' | 'kit_proactive',
): Promise<void> {
  const existing = await prisma.item.findFirst({ where: { id, userId }, include: { reminders: true } });
  if (!existing) throw notFound('Item not found');

  // For one-off items every scope means "delete it".
  if (!existing.recurrenceRule) {
    await prisma.item.delete({ where: { id } });
    await recordChange({ userId, itemId: null, action: 'delete', before: toItemDTO(existing), after: null, source });
    return;
  }

  if (scope === 'all') {
    await prisma.item.delete({ where: { id } });
    await recordChange({ userId, itemId: null, action: 'delete', before: toItemDTO(existing), after: null, source });
    return;
  }

  // Partial delete of a recurring series: record an exception date.
  await prisma.item.update({
    where: { id },
    data: { exdate: scope === 'this' ? toDateOnly(existing.startUtc ?? new Date()) : null, status: scope === 'this' ? 'cancelled' : 'cancelled' },
  });
  await recordChange({ userId, itemId: id, action: 'delete', before: toItemDTO(existing), after: null, source });
}

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}
