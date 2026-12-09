import { afterEach, describe, expect, it } from 'vitest';
import { applyPlan, planRange, storePlan } from '../src/planning/planner.js';
import { listChanges, undoLastChange } from '../src/modules/changes/service.js';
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

/** id -> start instant, so an undo can be compared against the prior schedule. */
async function snapshot(userId: string): Promise<Record<string, string | null>> {
  const items = await prisma.item.findMany({ where: { userId }, select: { id: true, startUtc: true } });
  return Object.fromEntries(items.map((i) => [i.id, i.startUtc?.toISOString() ?? null]));
}

describe('applyPlan records every change as voice and undoes cleanly', () => {
  it('schedules a new task, logs it as voice, and undo removes it', async () => {
    const u = await user();
    await createItem(u.id, { type: 'task', title: 'Deep work block', estimatedMinutes: 60, priority: 'high' });

    const before = await snapshot(u.id);
    const plan = await planRange(u.id, '2026-12-10', '2026-12-10', 'UTC');
    expect(plan.blocks.length).toBeGreaterThan(0);

    const result = await applyPlan(u.id, plan.planId);
    expect(result.applied).toBeGreaterThan(0);

    const planRows = (await listChanges(u.id)).filter((c) => c.action === 'plan');
    expect(planRows.length).toBeGreaterThan(0);
    expect(planRows.every((c) => c.source === 'voice')).toBe(true);

    // Undo every row the plan wrote, newest first.
    for (let i = 0; i < planRows.length; i++) await undoLastChange(u.id);

    expect(await snapshot(u.id)).toEqual(before);
  });

  it('creates one item and moves another, logging both as voice', async () => {
    const u = await user();
    const existing = await createItem(u.id, {
      type: 'task',
      title: 'Moved task',
      startUtc: '2026-12-10T08:00:00.000Z',
      endUtc: '2026-12-10T09:00:00.000Z',
      estimatedMinutes: 60,
    });

    // A hand-built plan guarantees both branches: itemId null (create) and set (move).
    // planRange cannot guarantee the create branch, because it only stages blocks
    // for tasks that already exist.
    const plan = storePlan({
      dayStartIso: '2026-12-10T00:00:00.000Z',
      dayEndIso: '2026-12-10T23:59:59.000Z',
      blocks: [
        {
          itemId: null,
          title: 'Brand new block',
          type: 'task',
          startUtc: '2026-12-10T09:00:00.000Z',
          endUtc: '2026-12-10T10:00:00.000Z',
          reason: 'test: create branch',
        },
        {
          itemId: existing.id,
          title: 'Moved task',
          type: 'task',
          startUtc: '2026-12-10T14:00:00.000Z',
          endUtc: '2026-12-10T15:00:00.000Z',
          reason: 'test: move branch',
        },
      ],
      unplaced: [],
      notes: [],
    });

    const result = await applyPlan(u.id, plan.planId);
    expect(result.applied).toBe(2);
    expect(result.skipped).toBe(0);

    const items = await prisma.item.findMany({ where: { userId: u.id } });
    const createdItem = items.find((i) => i.title === 'Brand new block');
    const movedItem = items.find((i) => i.id === existing.id);

    expect(createdItem?.startUtc?.toISOString()).toBe('2026-12-10T09:00:00.000Z');
    expect(movedItem?.startUtc?.toISOString()).toBe('2026-12-10T14:00:00.000Z');

    const planRows = (await listChanges(u.id)).filter((c) => c.action === 'plan');
    expect(planRows).toHaveLength(2);
    expect(planRows.every((c) => c.source === 'voice')).toBe(true);
  });

  it('undoes both branches back to the exact prior state', async () => {
    const u = await user();
    const existing = await createItem(u.id, {
      type: 'task',
      title: 'Moved task',
      startUtc: '2026-12-10T08:00:00.000Z',
      endUtc: '2026-12-10T09:00:00.000Z',
      estimatedMinutes: 60,
    });

    const before = await prisma.item.findMany({
      where: { userId: u.id },
      select: { id: true, startUtc: true },
      orderBy: { id: 'asc' },
    });

    const plan = storePlan({
      dayStartIso: '2026-12-10T00:00:00.000Z',
      dayEndIso: '2026-12-10T23:59:59.000Z',
      blocks: [
        { itemId: null, title: 'Brand new block', type: 'task', startUtc: '2026-12-10T09:00:00.000Z', endUtc: '2026-12-10T10:00:00.000Z', reason: 'create' },
        { itemId: existing.id, title: 'Moved task', type: 'task', startUtc: '2026-12-10T14:00:00.000Z', endUtc: '2026-12-10T15:00:00.000Z', reason: 'move' },
      ],
      unplaced: [],
      notes: [],
    });

    await applyPlan(u.id, plan.planId);

    const planRows = (await listChanges(u.id)).filter((c) => c.action === 'plan');
    expect(planRows).toHaveLength(2);
    for (let i = 0; i < planRows.length; i++) await undoLastChange(u.id);

    const after = await prisma.item.findMany({
      where: { userId: u.id },
      select: { id: true, startUtc: true },
      orderBy: { id: 'asc' },
    });

    expect(after).toEqual(before);
  });
});
