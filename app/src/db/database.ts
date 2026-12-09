import * as SQLite from 'expo-sqlite';
import type { ItemDTO, MemoryFactDTO, PreferencesDTO } from '@kit/shared';

/**
 * The device cache is the source of truth for rendering. Everything the app shows
 * comes from here, so a dead network never blanks the screen. The server is synced
 * into it, and manual edits are written here first.
 */
let db: SQLite.SQLiteDatabase | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (db) return db;
  db = await SQLite.openDatabaseAsync('kit.db');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY NOT NULL,
      updated_at TEXT NOT NULL,
      json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at);
  `);
  return db;
}

interface ItemRow {
  json: string;
}

export async function readItems(): Promise<ItemDTO[]> {
  const database = await getDb();
  const rows = await database.getAllAsync<ItemRow>('SELECT json FROM items ORDER BY updated_at ASC');
  return rows.map((r) => JSON.parse(r.json) as ItemDTO);
}

export async function cacheItems(items: ItemDTO[]): Promise<void> {
  const database = await getDb();
  await database.withTransactionAsync(async () => {
    for (const item of items) {
      await database.runAsync(
        `INSERT INTO items (id, updated_at, json) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, json = excluded.json
         WHERE excluded.updated_at >= items.updated_at`,
        item.id,
        item.updatedAt,
        JSON.stringify(item),
      );
    }
  });
}

export async function putItem(item: ItemDTO): Promise<void> {
  const database = await getDb();
  await database.runAsync(
    `INSERT INTO items (id, updated_at, json) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, json = excluded.json`,
    item.id,
    item.updatedAt,
    JSON.stringify(item),
  );
}

export async function removeItem(id: string): Promise<void> {
  const database = await getDb();
  await database.runAsync('DELETE FROM items WHERE id = ?', id);
}

export async function getMeta(key: string): Promise<string | null> {
  const database = await getDb();
  const row = await database.getFirstAsync<{ value: string | null }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  const database = await getDb();
  await database.runAsync(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
}

export async function queueTranscript(text: string): Promise<void> {
  const database = await getDb();
  await database.runAsync('INSERT INTO outbox (text, created_at) VALUES (?, ?)', text, new Date().toISOString());
}

export async function readOutbox(): Promise<{ id: number; text: string }[]> {
  const database = await getDb();
  return database.getAllAsync<{ id: number; text: string }>('SELECT id, text FROM outbox ORDER BY id ASC');
}

export async function dropOutbox(id: number): Promise<void> {
  const database = await getDb();
  await database.runAsync('DELETE FROM outbox WHERE id = ?', id);
}

export async function outboxCount(): Promise<number> {
  const database = await getDb();
  const row = await database.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outbox');
  return row?.n ?? 0;
}

export async function cachePreferences(prefs: PreferencesDTO): Promise<void> {
  await setMeta('preferences', JSON.stringify(prefs));
}

export async function readPreferences(): Promise<PreferencesDTO | null> {
  const raw = await getMeta('preferences');
  return raw ? (JSON.parse(raw) as PreferencesDTO) : null;
}

export async function cacheMemory(facts: MemoryFactDTO[]): Promise<void> {
  await setMeta('memory', JSON.stringify(facts));
}

export async function readMemory(): Promise<MemoryFactDTO[]> {
  const raw = await getMeta('memory');
  return raw ? (JSON.parse(raw) as MemoryFactDTO[]) : [];
}

/** Used on sign-out: the next account must not inherit this one's schedule. */
export async function wipeLocalData(): Promise<void> {
  const database = await getDb();
  await database.execAsync('DELETE FROM items; DELETE FROM meta; DELETE FROM outbox;');
}
