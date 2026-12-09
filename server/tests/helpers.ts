import { prisma } from '../src/db.js';
import * as itemsService from '../src/modules/items/service.js';

export const TEST_TZ = 'Europe/London';

let counter = 0;

/** Fresh user per test: cascade deletes make cleanup a single row delete. */
export async function createTestUser(opts: { timezone?: string; autoConfirm?: boolean } = {}) {
  counter++;
  const user = await prisma.user.create({
    data: {
      email: `test-${Date.now()}-${counter}@kit.test`,
      name: 'Test User',
      timezone: opts.timezone ?? TEST_TZ,
      locale: 'en-GB',
      preferences: { create: { autoConfirm: opts.autoConfirm ?? false } },
    },
    include: { preferences: true },
  });
  return user;
}

export async function cleanupUser(userId: string): Promise<void> {
  await prisma.pendingAction.deleteMany({ where: { userId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: userId } });
}

export { prisma };

/**
 * Test-side wrappers. Production callers must pass an explicit source, so the
 * service has no default; tests are manual by definition.
 */
export const createItem = (
  userId: string,
  input: Parameters<typeof itemsService.createItem>[1],
): ReturnType<typeof itemsService.createItem> => itemsService.createItem(userId, input, 'manual');

export const updateItem = (
  userId: string,
  id: string,
  input: Parameters<typeof itemsService.updateItem>[2],
): ReturnType<typeof itemsService.updateItem> => itemsService.updateItem(userId, id, input, 'manual');

export const setStatus = (
  userId: string,
  id: string,
  status: Parameters<typeof itemsService.setStatus>[2],
): ReturnType<typeof itemsService.setStatus> => itemsService.setStatus(userId, id, status, 'manual');

export const deleteItem = (
  userId: string,
  id: string,
  scope?: Parameters<typeof itemsService.deleteItem>[2],
  source?: Parameters<typeof itemsService.deleteItem>[3],
): ReturnType<typeof itemsService.deleteItem> =>
  itemsService.deleteItem(userId, id, scope ?? 'all', source ?? 'manual');

