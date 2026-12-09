import { create } from 'zustand';
import type { ItemDTO, MemoryFactDTO, PreferencesDTO } from '@kit/shared';
import { api, isOffline } from '../api/client';
import { putItem, readItems, readMemory, readPreferences, removeItem } from '../db/database';
import { syncNow } from '../sync';

interface ScheduleState {
  items: ItemDTO[];
  preferences: PreferencesDTO | null;
  memory: MemoryFactDTO[];
  loading: boolean;
  offline: boolean;
  syncing: boolean;
  lastError: string | null;

  loadLocal: () => Promise<void>;
  refresh: () => Promise<void>;
  saveItem: (item: ItemDTO) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  completeItem: (id: string) => Promise<void>;
  setMemory: (facts: MemoryFactDTO[]) => void;
  setPreferences: (prefs: PreferencesDTO) => void;
}

export const useSchedule = create<ScheduleState>((set, get) => ({
  items: [],
  preferences: null,
  memory: [],
  loading: true,
  offline: false,
  syncing: false,
  lastError: null,

  async loadLocal() {
    const [items, preferences, memory] = await Promise.all([readItems(), readPreferences(), readMemory()]);
    set({ items, preferences, memory, loading: false });
  },

  async refresh() {
    if (get().syncing) return;
    set({ syncing: true, lastError: null });
    try {
      const result = await syncNow();
      const [items, preferences, memory] = await Promise.all([readItems(), readPreferences(), readMemory()]);
      set({ items, preferences, memory, offline: result.offline, syncing: false });
    } catch (err) {
      set({ syncing: false, lastError: err instanceof Error ? err.message : 'Sync failed' });
    }
  },

  async saveItem(item) {
    const previous = get().items.find((i) => i.id === item.id);
    await putItem(item);
    set({ items: [item, ...get().items.filter((i) => i.id !== item.id)] });
    try {
      const saved = await api<ItemDTO>(
        previous ? `/items/${item.id}` : '/items',
        { method: previous ? 'PATCH' : 'POST', body: toPayload(item) },
      );
      await putItem(saved);
      set({ items: [saved, ...get().items.filter((i) => i.id !== saved.id)] });
    } catch (err) {
      if (isOffline(err)) {
        // Local write stands; the next sync reconciles.
        set({ offline: true });
        return;
      }
      if (previous) {
        await putItem(previous);
        set({ items: [previous, ...get().items.filter((i) => i.id !== previous.id)] });
      }
      throw err;
    }
  },

  async deleteItem(id) {
    const existing = get().items.find((i) => i.id === id);
    await removeItem(id);
    set({ items: get().items.filter((i) => i.id !== id) });
    try {
      await api(`/items/${id}`, { method: 'DELETE' });
    } catch (err) {
      if (isOffline(err)) {
        set({ offline: true });
        return;
      }
      if (existing) {
        await putItem(existing);
        set({ items: [existing, ...get().items] });
      }
      throw err;
    }
  },

  async completeItem(id) {
    const existing = get().items.find((i) => i.id === id);
    if (!existing) return;
    await api(`/items/${id}/complete`, { method: 'POST' }).catch(() => undefined);
    const next: ItemDTO = { ...existing, status: 'done', updatedAt: new Date().toISOString() };
    await putItem(next);
    set({ items: get().items.map((i) => (i.id === id ? next : i)) });
  },

  setMemory(facts) {
    set({ memory: facts });
  },

  setPreferences(preferences) {
    set({ preferences });
  },
}));

function toPayload(item: ItemDTO) {
  return {
    type: item.type,
    title: item.title,
    notes: item.notes,
    startUtc: item.startUtc,
    endUtc: item.endUtc,
    allDay: item.allDay,
    deadlineUtc: item.deadlineUtc,
    estimatedMinutes: item.estimatedMinutes,
    priority: item.priority,
    status: item.status,
    category: item.category,
    location: item.location,
    recurrenceRule: item.recurrenceRule,
  };
}
