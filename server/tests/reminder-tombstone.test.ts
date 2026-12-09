import { afterEach, describe, expect, it } from 'vitest';
import { rescheduleReminders } from '../src/modules/notifications/reminder-service.js';
import { createItem } from './helpers.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

describe('a sync-deleted event schedules no reminder', () => {
  it('removes undelivered reminders and never re-derives them', async () => {
    const user = await createTestUser({ timezone: 'UTC' });
    created.push(user.id);

    const event = await createItem(user.id, {
      type: 'event',
      title: 'Dentist',
      startUtc: new Date(Date.now() + 3 * 3600_000).toISOString(),
      endUtc: new Date(Date.now() + 4 * 3600_000).toISOString(),
      reminders: [{ fireAtUtc: new Date(Date.now() + 2 * 3600_000).toISOString(), channel: 'both' }],
    });

    expect(await prisma.reminder.count({ where: { itemId: event.id, delivered: false } })).toBe(1);

    // Exactly what a sync delete produces: cancelled status plus a tombstone.
    await prisma.item.update({ where: { id: event.id }, data: { status: 'cancelled', deletedAt: new Date() } });

    await rescheduleReminders(user.id, event.id);

    expect(await prisma.reminder.count({ where: { itemId: event.id, delivered: false } })).toBe(0);
  });

  it('also drops reminders when only the tombstone is set', async () => {
    const user = await createTestUser({ timezone: 'UTC' });
    created.push(user.id);

    const event = await createItem(user.id, {
      type: 'event',
      title: 'Checkup',
      startUtc: new Date(Date.now() + 3 * 3600_000).toISOString(),
      endUtc: new Date(Date.now() + 4 * 3600_000).toISOString(),
      reminders: [{ fireAtUtc: new Date(Date.now() + 2 * 3600_000).toISOString(), channel: 'both' }],
    });

    await prisma.item.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
    await rescheduleReminders(user.id, event.id);

    expect(await prisma.reminder.count({ where: { itemId: event.id, delivered: false } })).toBe(0);
  });
});
