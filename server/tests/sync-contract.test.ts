import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryStore } from '../src/sync/memory-store.js';
import { createNodeStore } from '../src/sync/node-store.js';
import type { SyncItemRow, SyncStore } from '../src/sync/ports.js';

/**
 * One contract, two implementations. The memory store is what the web harness
 * runs on, so passing here means the browser shim behaves like real SQLite for
 * everything sync depends on.
 */
const adapters: { name: string; make: () => SyncStore }[] = [
  { name: 'node:sqlite', make: () => createNodeStore() },
  { name: 'in-memory (web harness)', make: () => createMemoryStore() },
];

const row = (over: Partial<SyncItemRow> & { id: string; userId: string }): SyncItemRow => ({
  title: 'Item',
  startUtc: null,
  endUtc: null,
  status: 'pending',
  updatedAt: '2026-12-10T10:00:00.000Z',
  deletedAt: null,
  syncSeq: null,
  ...over,
});

for (const adapter of adapters) {
  describe(`SyncStore contract — ${adapter.name}`, () => {
    let store: SyncStore;

    afterEach(async () => {
      await store?.close();
    });

    it('stores and reads a row back field for field', async () => {
      store = adapter.make();
      const input = row({ id: 'a', userId: 'u1', title: 'Client call', startUtc: '2026-12-10T15:00:00.000Z' });
      await store.upsertItem(input);

      const read = await store.getItem('a');
      expect(read).toMatchObject({
        id: 'a',
        userId: 'u1',
        title: 'Client call',
        startUtc: '2026-12-10T15:00:00.000Z',
        deletedAt: null,
      });
      expect(read?.syncSeq).toBeGreaterThan(0);
    });

    it('scopes rows to their user', async () => {
      store = adapter.make();
      await store.upsertItem(row({ id: 'a', userId: 'u1' }));
      await store.upsertItem(row({ id: 'b', userId: 'u2' }));

      expect((await store.listItems('u1')).map((r) => r.id)).toEqual(['a']);
      expect((await store.listItems('u2')).map((r) => r.id)).toEqual(['b']);
    });

    it('returns rows strictly after a cursor, in sequence order', async () => {
      store = adapter.make();
      await store.upsertItem(row({ id: 'a', userId: 'u1' }));
      const first = (await store.getItem('a'))?.syncSeq as number;
      await store.upsertItem(row({ id: 'b', userId: 'u1' }));
      await store.upsertItem(row({ id: 'c', userId: 'u1' }));

      const after = await store.itemsSince('u1', first);
      expect(after.map((r) => r.id)).toEqual(['b', 'c']);
    });

    it('round-trips the cursor and reports maxSeq', async () => {
      store = adapter.make();
      await store.upsertItem(row({ id: 'a', userId: 'u1' }));
      await store.upsertItem(row({ id: 'b', userId: 'u1' }));

      expect(await store.getCursor('u1')).toBe(0);
      await store.setCursor('u1', 2);
      expect(await store.getCursor('u1')).toBe(2);
      expect(await store.maxSeq('u1')).toBe(2);
    });

    it('pulls a row committed later even though its timestamp is earlier', async () => {
      store = adapter.make();
      // A is committed first but claims a LATER updatedAt than B.
      await store.upsertItem(row({ id: 'a', userId: 'u1', title: 'First commit', updatedAt: '2026-12-10T12:00:00.000Z' }));
      const seqAfterA = await store.maxSeq('u1');

      // B is committed afterwards (slow device) carrying an earlier timestamp.
      await store.upsertItem(row({ id: 'b', userId: 'u1', title: 'Late commit', updatedAt: '2026-12-10T09:00:00.000Z' }));

      const delta = await store.itemsSince('u1', seqAfterA);
      expect(delta.map((r) => r.id)).toEqual(['b']);
    });

    it('keeps sequences monotonic when the same row is written again', async () => {
      store = adapter.make();
      await store.upsertItem(row({ id: 'a', userId: 'u1', title: 'v1' }));
      const before = (await store.getItem('a'))?.syncSeq as number;

      await store.upsertItem(row({ id: 'a', userId: 'u1', title: 'v2', updatedAt: '2026-12-10T11:00:00.000Z' }));
      const after = await store.getItem('a');

      expect(after?.title).toBe('v2');
      expect(after?.syncSeq).toBeGreaterThan(before);
    });

    it('retains a tombstoned row so deletes can participate in LWW', async () => {
      store = adapter.make();
      await store.upsertItem(row({ id: 'a', userId: 'u1', deletedAt: '2026-12-10T12:00:00.000Z', status: 'cancelled' }));

      const read = await store.getItem('a');
      expect(read).not.toBeNull();
      expect(read?.deletedAt).toBe('2026-12-10T12:00:00.000Z');
      expect(await store.listItems('u1')).toHaveLength(1);
    });
  });
}
