import type { Item, Preferences, Reminder } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../../db.js';
import { isWithinDND } from '../../lib/dates.js';

/**
 * Derives the reminder list for an item when the caller did not pass explicit ones.
 * Event/reminder items -> start - defaultEventLead; tasks -> planned start - defaultTaskLead.
 * The reminder record stores `delivered=false`; the client mirrors it as a local notification
 * and the backend job pushes when the time arrives (deduped by `delivered`).
 */
export function defaultRemindersFor(item: Item, prefs: Preferences): { fireAtUtc: Date; channel: string }[] {
  if (item.recurrenceRule) return [];
  const anchor = item.startUtc ?? item.deadlineUtc;
  if (!anchor) return [];
  const lead = item.type === 'task' ? prefs.defaultReminderTaskMin : prefs.defaultReminderEventMin;
  const fireAt = new Date(anchor.getTime() - lead * 60_000);
  if (fireAt.getTime() <= Date.now()) return [];
  return [{ fireAtUtc: fireAt, channel: 'both' }];
}

/**
 * Cancels scheduled pushes for an item when it is done/cancelled or its times change,
 * then re-derives them. Idempotent: safe to call repeatedly.
 */
export async function rescheduleReminders(userId: string, itemId: string): Promise<Reminder[]> {
  const item = await prisma.item.findFirst({ where: { id: itemId, userId } });
  if (!item) return [];

  // A tombstoned row is deleted from the user's point of view, even if its
  // status has not been flipped yet.
  if (item.deletedAt || item.status !== 'pending') {
    // Cancelled/done items must never fire: remove undelivered reminders entirely.
    await prisma.reminder.deleteMany({ where: { itemId, delivered: false } });
    return [];
  }

  const prefs = await prisma.preferences.findUnique({ where: { userId } });
  const existing = await prisma.reminder.findMany({ where: { itemId, delivered: false } });
  if (!prefs) return existing;

  if (existing.length === 0) {
    const defaults = defaultRemindersFor(item, prefs);
    for (const r of defaults) {
      await prisma.reminder.create({ data: { itemId, fireAtUtc: r.fireAtUtc, channel: r.channel } });
    }
  }
  return prisma.reminder.findMany({ where: { itemId } });
}

/** Returns reminders whose fire time has arrived and that respect DND (unless urgent). */
export async function dueReminders(now = new Date()): Promise<
  { reminder: Reminder; item: Item; prefs: Preferences | null }[]
> {
  const reminders = await prisma.reminder.findMany({
    where: { delivered: false, fireAtUtc: { lte: now } },
    include: { item: true },
    take: 200,
  });
  const out: { reminder: Reminder; item: Item; prefs: Preferences | null }[] = [];
  for (const r of reminders) {
    if (r.item.deletedAt) continue;
    if (r.item.status !== 'pending') continue;
    const prefs = await prisma.preferences.findUnique({ where: { userId: r.item.userId } });
    const user = await prisma.user.findUnique({ where: { id: r.item.userId } });
    if (!user) continue;
    const local = DateTime.fromJSDate(r.fireAtUtc, { zone: user.timezone });
    const urgent = r.item.priority === 'urgent';
    if (prefs && !urgent && isWithinDND(local, prefs.dndStart, prefs.dndEnd)) continue;
    out.push({ reminder: r, item: r.item, prefs });
  }
  return out;
}
