import { afterEach, describe, expect, it } from 'vitest';
import { createItem, setStatus, updateItem } from './helpers.js';
import { defaultRemindersFor, rescheduleReminders } from '../src/modules/notifications/reminder-service.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

describe('defaultRemindersFor', () => {
  it('puts an event reminder at the configured lead time', () => {
    const start = new Date(Date.now() + 24 * 3600_000);
    const item = {
      id: 'x',
      type: 'event',
      startUtc: start,
      endUtc: new Date(start.getTime() + 3600_000),
      deadlineUtc: null,
      recurrenceRule: null,
    } as never;
    const prefs = { defaultReminderEventMin: 15, defaultReminderTaskMin: 0 } as never;

    const reminders = defaultRemindersFor(item, prefs);
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.fireAtUtc.getTime()).toBe(start.getTime() - 15 * 60_000);
  });

  it('skips recurring templates (occurrences carry their own reminders)', () => {
    const item = { type: 'event', startUtc: new Date(Date.now() + 86_400_000), recurrenceRule: 'FREQ=DAILY' } as never;
    expect(defaultRemindersFor(item, { defaultReminderEventMin: 15, defaultReminderTaskMin: 0 } as never)).toEqual([]);
  });

  it('never creates a reminder in the past', () => {
    const item = { type: 'event', startUtc: new Date(Date.now() - 3600_000), endUtc: null, recurrenceRule: null } as never;
    expect(defaultRemindersFor(item, { defaultReminderEventMin: 15, defaultReminderTaskMin: 0 } as never)).toEqual([]);
  });
});

describe('reminder lifecycle', () => {
  it('creates a reminder when an item is written and removes it when cancelled', async () => {
    const user = await createTestUser();
    created.push(user.id);

    const start = new Date(Date.now() + 2 * 3600_000);
    const item = await createItem(user.id, {
      type: 'event',
      title: 'Client call',
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 3600_000).toISOString(),
    });

    await rescheduleReminders(user.id, item.id);
    let reminders = await prisma.reminder.findMany({ where: { itemId: item.id } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.fireAtUtc.getTime()).toBe(start.getTime() - 15 * 60_000);

    await setStatus(user.id, item.id, 'cancelled');
    reminders = await prisma.reminder.findMany({ where: { itemId: item.id } });
    expect(reminders.filter((r) => !r.delivered)).toHaveLength(0);
  });

  it('moves reminders when the item moves', async () => {
    const user = await createTestUser();
    created.push(user.id);

    const start = new Date(Date.now() + 2 * 3600_000);
    const item = await createItem(user.id, {
      type: 'event',
      title: 'Client call',
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 3600_000).toISOString(),
    });
    await rescheduleReminders(user.id, item.id);

    const movedTo = new Date(start.getTime() + 2 * 3600_000);
    await updateItem(user.id, item.id, {
      startUtc: movedTo.toISOString(),
      endUtc: new Date(movedTo.getTime() + 3600_000).toISOString(),
    });

    const reminders = await prisma.reminder.findMany({ where: { itemId: item.id } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.fireAtUtc.getTime()).toBe(movedTo.getTime() - 15 * 60_000);
  });

  it('replaces the reminder set when explicit reminders are supplied', async () => {
    const user = await createTestUser();
    created.push(user.id);

    const start = new Date(Date.now() + 3 * 3600_000);
    const item = await createItem(user.id, {
      type: 'event',
      title: 'Interview',
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 3600_000).toISOString(),
    });
    await rescheduleReminders(user.id, item.id);

    const custom = new Date(start.getTime() - 60 * 60_000).toISOString();
    await updateItem(user.id, item.id, { reminders: [{ fireAtUtc: custom, channel: 'both' }] });

    const reminders = await prisma.reminder.findMany({ where: { itemId: item.id } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.fireAtUtc.toISOString()).toBe(custom);
  });

  it('rejects a reminder that would fire after the item starts', async () => {
    const user = await createTestUser();
    created.push(user.id);
    const start = new Date(Date.now() + 3600_000);

    await expect(
      createItem(user.id, {
        type: 'event',
        title: 'Late reminder',
        startUtc: start.toISOString(),
        endUtc: new Date(start.getTime() + 1800_000).toISOString(),
        reminders: [{ fireAtUtc: new Date(start.getTime() + 600_000).toISOString(), channel: 'both' }],
      }),
    ).rejects.toThrow(/after the item starts/);
  });

  it('is idempotent: rescheduling twice does not duplicate', async () => {
    const user = await createTestUser();
    created.push(user.id);
    const start = new Date(Date.now() + 4 * 3600_000);

    const item = await createItem(user.id, {
      type: 'event',
      title: 'Idempotent',
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 1800_000).toISOString(),
    });
    await rescheduleReminders(user.id, item.id);
    await rescheduleReminders(user.id, item.id);

    expect(await prisma.reminder.count({ where: { itemId: item.id } })).toBe(1);
  });
});
