import { afterEach, describe, expect, it } from 'vitest';
import { listItems } from '../src/modules/items/service.js';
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

async function tombstone(id: string) {
  await prisma.item.update({ where: { id }, data: { deletedAt: new Date(), status: 'cancelled' } });
}

describe('tombstoned items disappear from read paths', () => {
  it('are excluded from the items list', async () => {
    const u = await user();
    const alive = await createItem(u.id, { type: 'task', title: 'Alive' });
    const gone = await createItem(u.id, { type: 'task', title: 'Gone' });
    await tombstone(gone.id);

    const list = await listItems(u.id, {});
    expect(list.map((i) => i.id)).toEqual([alive.id]);
  });

  it('do not block time for the planner or free-slot search', async () => {
    const u = await user();
    const event = await createItem(u.id, {
      type: 'event',
      title: 'Cancelled meeting',
      startUtc: '2026-12-10T10:00:00.000Z',
      endUtc: '2026-12-10T11:00:00.000Z',
    });
    await tombstone(event.id);

    const blocks = await busyBlocks(u.id, new Date('2026-12-10T00:00:00.000Z'), new Date('2026-12-11T00:00:00.000Z'), 'UTC');
    expect(blocks).toEqual([]);
  });

  it('still block time while alive, so the exclusion is meaningful', async () => {
    const u = await user();
    await createItem(u.id, {
      type: 'event',
      title: 'Real meeting',
      startUtc: '2026-12-10T10:00:00.000Z',
      endUtc: '2026-12-10T11:00:00.000Z',
    });

    const blocks = await busyBlocks(u.id, new Date('2026-12-10T00:00:00.000Z'), new Date('2026-12-11T00:00:00.000Z'), 'UTC');
    expect(blocks).toHaveLength(1);
  });
});
