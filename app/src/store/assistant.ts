import { create } from 'zustand';
import type { AssistantResponse, AssistantChange } from '@kit/shared';
import { api, isOffline } from '../api/client';
import { queueTranscript } from '../db/database';
import { useSchedule } from './schedule';
import { speak } from '../voice/useVoice';

export interface Turn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  changes?: AssistantChange[];
  at: string;
}

interface AssistantState {
  conversationId: string | null;
  turns: Turn[];
  pending: AssistantResponse | null;
  busy: boolean;
  error: string | null;
  queuedNotice: string | null;
  send: (text: string, opts?: { spoken?: boolean }) => Promise<AssistantResponse | null>;
  confirm: () => Promise<void>;
  discard: () => Promise<void>;
  clear: () => void;
  dismissError: () => void;
}

let seq = 0;
const nextId = () => `t${++seq}`;

export const useAssistantStore = create<AssistantState>((set, get) => ({
  conversationId: null,
  turns: [],
  pending: null,
  busy: false,
  error: null,
  queuedNotice: null,

  async send(text, opts) {
    const clean = text.trim();
    if (!clean || get().busy) return null;

    set({
      busy: true,
      error: null,
      queuedNotice: null,
      turns: [...get().turns, { id: nextId(), role: 'user', text: clean, at: new Date().toISOString() }],
    });

    try {
      const res = await api<AssistantResponse>('/assistant/message', {
        method: 'POST',
        body: { text: clean, conversationId: get().conversationId },
      });

      set({
        busy: false,
        conversationId: res.conversationId,
        pending: res.requiresConfirmation ? res : null,
        turns: [
          ...get().turns,
          { id: nextId(), role: 'assistant', text: res.reply, changes: res.changes, at: new Date().toISOString() },
        ],
      });

      if (opts?.spoken !== false) speak(res.reply);
      if (!res.requiresConfirmation) void useSchedule.getState().refresh();
      return res;
    } catch (err) {
      if (isOffline(err)) {
        // Voice needs the network; keep the words so nothing is lost.
        await queueTranscript(clean);
        set({
          busy: false,
          queuedNotice: "You're offline — I've saved that and will handle it when you reconnect.",
        });
        return null;
      }
      const message = err instanceof Error ? err.message : 'Something went wrong';
      set({ busy: false, error: message });
      return null;
    }
  },

  async confirm() {
    const pending = get().pending;
    if (!pending) return;
    set({ busy: true });
    try {
      await api('/assistant/confirm', {
        method: 'POST',
        body: { conversationId: pending.conversationId },
      });
      set({
        busy: false,
        pending: null,
        turns: [
          ...get().turns,
          { id: nextId(), role: 'assistant', text: 'Done — that is all in your schedule.', at: new Date().toISOString() },
        ],
      });
      await useSchedule.getState().refresh();
    } catch (err) {
      set({ busy: false, error: err instanceof Error ? err.message : 'Could not apply that' });
    }
  },

  async discard() {
    const pending = get().pending;
    if (!pending) return;
    set({ pending: null });
    await api('/assistant/discard', { method: 'POST', body: { conversationId: pending.conversationId } }).catch(
      () => undefined,
    );
    set({
      turns: [
        ...get().turns,
        { id: nextId(), role: 'assistant', text: 'No problem — I have not changed anything.', at: new Date().toISOString() },
      ],
    });
  },

  clear() {
    set({ turns: [], pending: null, conversationId: null, error: null, queuedNotice: null });
  },

  dismissError() {
    set({ error: null });
  },
}));
