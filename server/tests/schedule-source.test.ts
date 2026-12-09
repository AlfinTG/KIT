import { afterEach, describe, expect, it } from 'vitest';
import { executeTool } from '../src/tools/executor.js';
import { createItem, deleteItem, setStatus, updateItem } from './helpers.js';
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

const ctx = (userId: string, zone: string) => ({ userId, zone, conversationId: 'test', preview: false });
const call = (name: string, args: Record<string, unknown>) =>
  ({ name, arguments: args }) as unknown as Parameters<typeof executeTool>[1];

describe('schedule: ChangeLog records the true source', () => {
  it('logs a manual create as manual', async () => {
    const u = await user();
    await createItem(u.id, { type: 'task', title: 'Write report' });

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('manual');
  });

  it('logs a manual update and undoes it', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Write report' });
    await updateItem(u.id, item.id, { title: 'Write annual report' });

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('manual');

    await undoLastChange(u.id);
    const restored = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(restored.title).toBe('Write report');
  });

  it('logs a manual complete as manual and undoes it', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Call bank' });
    await setStatus(u.id, item.id, 'done');

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('manual');
    expect(latest?.action).toBe('complete');

    await undoLastChange(u.id);
    const restored = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(restored.status).toBe('pending');
  });

  it('logs a manual delete as manual and undoes it', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Old task' });
    await deleteItem(u.id, item.id, 'all');

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('manual');
    expect(latest?.action).toBe('delete');
  });

  it('logs a Kit-created event as voice', async () => {
    const u = await user();
    const result = await executeTool(
      ctx(u.id, u.timezone),
      call('create_event', { title: 'Client call', start_datetime: '2026-12-11T15:00:00Z', end_datetime: '2026-12-11T16:00:00Z' }),
    );
    expect(result.error).toBeUndefined();

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('voice');
    expect(latest?.action).toBe('create');
  });

  it('logs a Kit-created task as voice', async () => {
    const u = await user();
    const result = await executeTool(ctx(u.id, u.timezone), call('create_task', { title: 'Finish report' }));
    expect(result.error).toBeUndefined();

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('voice');
  });

  it('logs a Kit-created reminder as voice', async () => {
    const u = await user();
    const result = await executeTool(
      ctx(u.id, u.timezone),
      call('create_reminder', { text: 'Pay rent', datetime: '2026-12-12T09:00:00Z' }),
    );
    expect(result.error).toBeUndefined();

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('voice');
  });

  it('records a manual edit of a Kit-created item as manual, not voice', async () => {
    const u = await user();
    const item = await createItem(u.id, { type: 'task', title: 'Kit made this', createdBy: 'ai' });

    await updateItem(u.id, item.id, { title: 'I renamed it' });

    const [latest] = await listChanges(u.id);
    expect(latest?.source).toBe('manual');
    expect(latest?.action).toBe('update');
  });
});
