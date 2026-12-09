import type { SyncPullResponse } from '@kit/shared';
import { z } from 'zod';
import type { syncPullSchema } from '@kit/shared';
import { prisma } from '../../db.js';
import { toItemDTO } from '../items/service.js';
import { listChanges } from '../changes/service.js';
import { getPreferences } from '../preferences/service.js';
import { listMemory } from '../memory/service.js';

/**
 * Pull-based sync: the client sends the `since` cursor it last saw and receives
 * everything created/updated after it. Items are the authoritative snapshot;
 * the change log lets the client rebuild an audit view and drive conflict UI.
 */
export async function pull(userId: string, input: z.infer<typeof syncPullSchema>): Promise<SyncPullResponse> {
  const since = input.since ? new Date(input.since) : null;
  const where = since ? { userId, updatedAt: { gt: since } } : { userId };

  const [items, changes, preferences, memory] = await Promise.all([
    prisma.item.findMany({ where, include: { reminders: true }, orderBy: { updatedAt: 'asc' } }),
    listChanges(userId),
    getPreferences(userId),
    listMemory(userId),
  ]);

  return {
    serverTime: new Date().toISOString(),
    items: items.map(toItemDTO),
    changes,
    preferences,
    memory,
  };
}
