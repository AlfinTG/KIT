import { afterEach, describe, expect, it } from 'vitest';
import { listItems, updateItem } from '../src/modules/items/service.js';
import { undoLastChange } from '../src/modules/changes/service.js';
import { busyBlocks } from '../src/planning/conflicts.js';
import { createItem } from './helpers.js';
import { cleanupUser, createTestUser, prisma } from './helpers.js';

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
});

async function user() {
  const u = await createTestUser({ timezone: 'UTC' });
  created.push(u.id);
  return u;
}

describe('undo of a synced delete', () => {
  it('clears the tombstone so the item returns to the list and blocks time again', async () => {
    const u = await user();
    const event = await createItem(u.id, {
      type: 'event',
      title: 'Dentist',
      startUtc: '2026-12-10T10:00:00.000Z',
      endUtc: '2026-12-10T11:00:00.000Z',
    });

    // Exactly what /sync/push does for a delete op.
    await updateItem(u.id, event.id, { status: 'cancelled' }, 'manual');
    await prisma.item.update({ where: { id: event.id }, data: { deletedAt: new Date() } });

    const from = new Date('2026-12-10T00:00:00.000Z');
    const to = new Date('2026-12-11T00:00:00.000Z');

    expect((await listItems(u.id, {})).map((i) => i.id)).not.toContain(event.id);
    expect(await busyBlocks(u.id, from, to, 'UTC')).toEqual([]);

    await undoLastChange(u.id);

    const list = await listItems(u.id, {});
    expect(list.map((i) => i.id)).toContain(event.id);
    expect(await busyBlocks(u.id, from, to, 'UTC')).toHaveLength(1);
  });
});
