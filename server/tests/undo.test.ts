import { afterEach, describe, expect, it } from 'vitest';
import { createItem, deleteItem, updateItem } from './helpers.js';
import { listChanges, undoLastChange } from '../src/modules/changes/service.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

async function user() {
  const u = await createTestUser();
  created.push(u.id);
  return u;
}

describe('undo', () => {
  it('undoes a create by removing the item', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Book flights' });

    expect(await prisma.item.count({ where: { userId: u.id } })).toBe(1);
    const result = await undoLastChange(u.id);
    expect(result.message).toContain('Book flights');
    expect(await prisma.item.count({ where: { userId: u.id } })).toBe(0);
    void item;
  });

  it('undoes an update by restoring the previous snapshot', async () => {
    const u = await user();
    const item = await createItem(u.id, {
      type: 'event',
      title: 'Client call',
      startUtc: '2026-12-10T15:00:00.000Z',
      endUtc: '2026-12-10T16:00:00.000Z',
    });
    await updateItem(u.id, item.id, { title: 'Client call (moved)', startUtc: '2026-12-11T15:00:00.000Z' });

    await undoLastChange(u.id);

    const restored = await prisma.item.findUnique({ where: { id: item.id } });
    expect(restored?.title).toBe('Client call');
    expect(restored?.startUtc?.toISOString()).toBe('2026-12-10T15:00:00.000Z');
  });

  it('undoes a delete by recreating the item with the same id', async () => {
    const u = await user();
    const item = await createItem(u.id, {
      type: 'event',
      title: 'Dentist',
      startUtc: '2026-12-11T15:00:00.000Z',
      endUtc: '2026-12-11T16:00:00.000Z',
      location: 'High Street',
    });
    await deleteItem(u.id, item.id, 'all', 'voice');
    expect(await prisma.item.findUnique({ where: { id: item.id } })).toBeNull();

    await undoLastChange(u.id);

    const restored = await prisma.item.findUnique({ where: { id: item.id } });
    expect(restored?.title).toBe('Dentist');
    expect(restored?.location).toBe('High Street');
  });

  it('marks each undone change so a second undo moves further back', async () => {
    const u = await user();
    const first = await createItem(u.id, { type: 'task', title: 'First' });
    await createItem(u.id, { type: 'task', title: 'Second' });

    await undoLastChange(u.id);
    expect(await prisma.item.count({ where: { userId: u.id } })).toBe(1);

    await undoLastChange(u.id);
    expect(await prisma.item.count({ where: { userId: u.id } })).toBe(0);
    void first;
  });

  it('refuses to undo when there is nothing left', async () => {
    const u = await user();
    await expect(undoLastChange(u.id)).rejects.toThrow(/nothing to undo/i);
  });

  it('keeps a full audit trail per item', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Draft' });
    await updateItem(u.id, item.id, { title: 'Draft v2' });

    const changes = await listChanges(u.id, item.id);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    expect(changes[0]!.action).toBe('update');
    expect(changes.some((c) => c.action === 'create')).toBe(true);
  });

  it('restores reminders along with the item on undo', async () => {
    const u = await user();
    const start = new Date(Date.now() + 5 * 3600_000);
    const item = await createItem(u.id, {
      type: 'event',
      title: 'With reminder',
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 3600_000).toISOString(),
      reminders: [{ fireAtUtc: new Date(start.getTime() - 900_000).toISOString(), channel: 'both' }],
    });
    await deleteItem(u.id, item.id, 'all', 'voice');
    await undoLastChange(u.id);

    const reminders = await prisma.reminder.findMany({ where: { itemId: item.id } });
    expect(reminders).toHaveLength(1);
  });
});
