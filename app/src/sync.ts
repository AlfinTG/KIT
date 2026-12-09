import type { ChangeLogDTO, ItemDTO, MemoryFactDTO, PreferencesDTO, SyncPullResponse } from '@kit/shared';
import { api, isOffline } from './api/client';
import {
  cacheItems,
  cacheMemory,
  cachePreferences,
  dropOutbox,
  getMeta,
  putItem,
  readOutbox,
  setMeta,
} from './db/database';

export interface SyncResult {
  offline: boolean;
  pulled: number;
  previews: { conversationId: string; reply: string; requiresConfirmation: boolean }[];
}

/**
 * Pull-based sync. The cursor is the server's clock at the last successful pull,
 * so a later pull returns exactly what changed. Local writes are never clobbered:
 * the item upsert keeps the row with the newer `updatedAt`.
 */
export async function syncNow(): Promise<SyncResult> {
  const since = await getMeta('syncCursor');

  try {
    const data = await api<SyncPullResponse>('/sync/pull', {
      method: 'POST',
      body: since ? { since } : {},
    });

    await cacheItems(data.items);
    if (data.preferences) await cachePreferences(data.preferences);
    await cacheMemory(data.memory);
    await setMeta('syncCursor', data.serverTime);
    await setMeta('lastSync', new Date().toISOString());

    const previews = await flushOutbox();
    void (data.changes as ChangeLogDTO[]);
    void (data.memory as MemoryFactDTO[]);
    void (data.preferences as PreferencesDTO | null);

    return { offline: false, pulled: data.items.length, previews };
  } catch (err) {
    if (isOffline(err)) return { offline: true, pulled: 0, previews: [] };
    throw err;
  }
}

/** Sends transcripts captured while offline, oldest first. */
export async function flushOutbox(): Promise<{ conversationId: string; reply: string; requiresConfirmation: boolean }[]> {
  const queued = await readOutbox();
  const results: { conversationId: string; reply: string; requiresConfirmation: boolean }[] = [];

  for (const entry of queued) {
    try {
      const res = await api<{ conversationId: string; reply: string; requiresConfirmation: boolean }>('/assistant/message', {
        method: 'POST',
        body: { text: entry.text },
      });
      results.push({ conversationId: res.conversationId, reply: res.reply, requiresConfirmation: res.requiresConfirmation });
      await dropOutbox(entry.id);
    } catch (err) {
      if (isOffline(err)) break;
      // A content error (e.g. rate limited) should not wedge the queue forever.
      await dropOutbox(entry.id);
    }
  }
  return results;
}

/** Applies a server response item into the local cache so the UI updates at once. */
export async function cacheServerItem(item: ItemDTO): Promise<void> {
  await putItem(item);
}
