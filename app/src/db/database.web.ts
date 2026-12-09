import type { ItemDTO, MemoryFactDTO, PreferencesDTO } from '@kit/shared';

/**
 * Web is a test harness only: `expo-sqlite` has no web implementation, so the
 * native module throws at import time and blanks the page. This module mirrors
 * the native interface with process-memory storage, which is enough for the
 * browser smoke test. Real offline caching is native-only.
 */
const items = new Map<string, ItemDTO>();
const meta = new Map<string, string>();
let outbox: { id: number; text: string }[] = [];
let nextOutboxId = 1;
let preferences: PreferencesDTO | null = null;
let memory: MemoryFactDTO[] = [];

export async function getDb(): Promise<never> {
  throw new Error('SQLite is not available on web (test harness only)');
}

export async function readItems(): Promise<ItemDTO[]> {
  return [...items.values()];
}

export async function cacheItems(next: ItemDTO[]): Promise<void> {
  items.clear();
  for (const item of next) items.set(item.id, item);
}

export async function putItem(item: ItemDTO): Promise<void> {
  items.set(item.id, item);
}

export async function removeItem(id: string): Promise<void> {
  items.delete(id);
}

export async function getMeta(key: string): Promise<string | null> {
  return meta.get(key) ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  meta.set(key, value);
}

export async function queueTranscript(text: string): Promise<void> {
  outbox.push({ id: nextOutboxId++, text });
}

export async function readOutbox(): Promise<{ id: number; text: string }[]> {
  return [...outbox];
}

export async function dropOutbox(id: number): Promise<void> {
  outbox = outbox.filter((row) => row.id !== id);
}

export async function outboxCount(): Promise<number> {
  return outbox.length;
}

export async function cachePreferences(prefs: PreferencesDTO): Promise<void> {
  preferences = prefs;
}

export async function readPreferences(): Promise<PreferencesDTO | null> {
  return preferences;
}

export async function cacheMemory(facts: MemoryFactDTO[]): Promise<void> {
  memory = [...facts];
}

export async function readMemory(): Promise<MemoryFactDTO[]> {
  return [...memory];
}

export async function wipeLocalData(): Promise<void> {
  items.clear();
  meta.clear();
  outbox = [];
  preferences = null;
  memory = [];
}
