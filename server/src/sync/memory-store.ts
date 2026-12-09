import type { SyncItemRow, SyncStore } from './ports.js';

/**
 * In-memory SyncStore. The web shim runs on exactly this implementation, so the
 * adapter contract test that exercises it also covers the browser test harness.
 */
export function createMemoryStore(): SyncStore {
  const items = new Map<string, SyncItemRow>();
  const cursors = new Map<string, number>();
  let seq = 0;

  const ordered = (userId: string, since: number): SyncItemRow[] =>
    [...items.values()]
      .filter((row) => row.userId === userId)
      .filter((row) => (row.syncSeq ?? 0) > since)
      .sort((a, b) => (a.syncSeq ?? 0) - (b.syncSeq ?? 0));

  return {
    async upsertItem(row) {
      const assigned: number = row.syncSeq ?? ++seq;
      const next: SyncItemRow = { ...row, syncSeq: assigned };
      if (assigned > seq) seq = assigned;
      items.set(row.id, next);
    },
    async getItem(id) {
      return items.get(id) ?? null;
    },
    async listItems(userId) {
      return [...items.values()].filter((row) => row.userId === userId);
    },
    async itemsSince(userId, since) {
      return ordered(userId, since);
    },
    async getCursor(userId) {
      return cursors.get(userId) ?? 0;
    },
    async setCursor(userId, value) {
      cursors.set(userId, value);
    },
    async maxSeq(userId) {
      return ordered(userId, 0).reduce((max, row) => Math.max(max, row.syncSeq ?? 0), 0);
    },
    async close() {
      items.clear();
      cursors.clear();
    },
  };
}
