import { createRequire } from 'node:module';
import type { SyncItemRow, SyncStore } from './ports.js';

// `node:sqlite` is a builtin that Vite tries to resolve as a package by name,
// so it is loaded through require exactly like the CJS `rrule` import.
const require = createRequire(import.meta.url);

interface Statement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface DatabaseSyncLike {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path?: string) => DatabaseSyncLike };

/**
 * Real-SQLite adapter (Node's built-in node:sqlite) so the sync contract is
 * exercised against SQL semantics, not only against a Map.
 */
export function createNodeStore(filename = ':memory:'): SyncStore {
  const db = new DatabaseSync(filename);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_items (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT NOT NULL,
      startUtc TEXT,
      endUtc TEXT,
      status TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      deletedAt TEXT,
      syncSeq INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sync_items_user_seq ON sync_items (userId, syncSeq);
    CREATE TABLE IF NOT EXISTS sync_cursor (
      userId TEXT PRIMARY KEY,
      seq INTEGER NOT NULL
    );
  `);

  const nextSeq = (userId: string): number => {
    const row = db.prepare('SELECT MAX(syncSeq) AS maxSeq FROM sync_items WHERE userId = ?').get(userId) as
      | { maxSeq: number | null }
      | undefined;
    return (row?.maxSeq ?? 0) + 1;
  };

  const toRow = (raw: Record<string, unknown>): SyncItemRow => ({
    id: String(raw.id),
    userId: String(raw.userId),
    title: String(raw.title),
    startUtc: raw.startUtc === null ? null : String(raw.startUtc),
    endUtc: raw.endUtc === null ? null : String(raw.endUtc),
    status: String(raw.status),
    updatedAt: String(raw.updatedAt),
    deletedAt: raw.deletedAt === null ? null : String(raw.deletedAt),
    syncSeq: Number(raw.syncSeq),
  });

  return {
    async upsertItem(row) {
      const seq = row.syncSeq ?? nextSeq(row.userId);
      db.prepare(
        `INSERT INTO sync_items (id, userId, title, startUtc, endUtc, status, updatedAt, deletedAt, syncSeq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title, startUtc = excluded.startUtc, endUtc = excluded.endUtc,
           status = excluded.status, updatedAt = excluded.updatedAt,
           deletedAt = excluded.deletedAt, syncSeq = excluded.syncSeq`,
      ).run(
        row.id,
        row.userId,
        row.title,
        row.startUtc,
        row.endUtc,
        row.status,
        row.updatedAt,
        row.deletedAt,
        seq,
      );
    },

    async getItem(id) {
      const raw = db.prepare('SELECT * FROM sync_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      return raw ? toRow(raw) : null;
    },

    async listItems(userId) {
      const rows = db.prepare('SELECT * FROM sync_items WHERE userId = ? ORDER BY syncSeq').all(userId) as Record<
        string,
        unknown
      >[];
      return rows.map(toRow);
    },

    async itemsSince(userId, since) {
      const rows = db
        .prepare('SELECT * FROM sync_items WHERE userId = ? AND syncSeq > ? ORDER BY syncSeq')
        .all(userId, since) as Record<string, unknown>[];
      return rows.map(toRow);
    },

    async getCursor(userId) {
      const raw = db.prepare('SELECT seq FROM sync_cursor WHERE userId = ?').get(userId) as { seq: number } | undefined;
      return raw?.seq ?? 0;
    },

    async setCursor(userId, value) {
      db.prepare(
        `INSERT INTO sync_cursor (userId, seq) VALUES (?, ?)
         ON CONFLICT(userId) DO UPDATE SET seq = excluded.seq`,
      ).run(userId, value);
    },

    async maxSeq(userId) {
      const raw = db.prepare('SELECT MAX(syncSeq) AS maxSeq FROM sync_items WHERE userId = ?').get(userId) as
        | { maxSeq: number | null }
        | undefined;
      return raw?.maxSeq ?? 0;
    },

    async close() {
      db.close();
    },
  };
}
