export const ITEM_TYPES = ['event', 'task', 'reminder', 'note'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_STATUSES = ['pending', 'done', 'cancelled'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const CHANGE_SOURCES = ['voice', 'manual', 'system'] as const;
export type ChangeSource = (typeof CHANGE_SOURCES)[number];

export const RECURRENCE_SCOPES = ['this', 'this_and_future', 'all'] as const;
export type RecurrenceScope = (typeof RECURRENCE_SCOPES)[number];

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  timezone: string;
  locale: string;
  createdAt: string;
}

export interface PreferencesDTO {
  userId: string;
  wakeTime: string;
  sleepTime: string;
  workHoursStart: string;
  workHoursEnd: string;
  focusHoursStart: string | null;
  focusHoursEnd: string | null;
  defaultBufferMin: number;
  defaultReminderEventMin: number;
  defaultReminderTaskMin: number;
  dndStart: string | null;
  dndEnd: string | null;
  briefingTime: string;
  reviewTime: string;
  voiceEnabled: boolean;
  autoConfirm: boolean;
}

export interface MemoryFactDTO {
  id: string;
  userId: string;
  key: string;
  value: string;
  source: 'onboarding' | 'conversation' | 'manual';
  createdAt: string;
}

export interface ReminderDTO {
  id: string;
  itemId: string;
  fireAtUtc: string;
  channel: 'local' | 'push' | 'both';
  delivered: boolean;
  localNotificationId: string | null;
}

export interface ItemDTO {
  id: string;
  userId: string;
  type: ItemType;
  title: string;
  notes: string | null;
  /** ISO 8601 UTC */
  startUtc: string | null;
  endUtc: string | null;
  allDay: boolean;
  deadlineUtc: string | null;
  estimatedMinutes: number | null;
  priority: Priority;
  status: ItemStatus;
  category: string | null;
  location: string | null;
  recurrenceRule: string | null;
  parentRecurringId: string | null;
  /** Exception date (ISO date, user tz) for a skipped occurrence of a recurring item */
  exdate: string | null;
  createdBy: 'ai' | 'user';
  createdAt: string;
  updatedAt: string;
  reminders?: ReminderDTO[];
}

export interface ChangeLogDTO {
  id: string;
  userId: string;
  itemId: string | null;
  action: 'create' | 'update' | 'delete' | 'complete' | 'plan';
  beforeJson: string | null;
  afterJson: string | null;
  source: ChangeSource;
  undone: boolean;
  createdAt: string;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  toolCallsJson: string | null;
  createdAt: string;
}

export type ProposedAction =
  | { kind: 'create'; type: ItemType; title: string; startUtc?: string | null; endUtc?: string | null; deadlineUtc?: string | null }
  | { kind: 'update'; itemId: string; title: string; changes: Record<string, unknown> }
  | { kind: 'delete'; itemId: string; title: string }
  | { kind: 'complete'; itemId: string; title: string };

export interface AssistantChange {
  itemId: string | null;
  action: string;
  summary: string;
}

export interface AssistantResponse {
  conversationId: string;
  messageId: string;
  reply: string;
  /** True when changes are staged awaiting user confirmation */
  requiresConfirmation: boolean;
  changes: AssistantChange[];
  proposedActions: ProposedAction[];
  undoAvailable: boolean;
}

export interface SyncPullResponse {
  serverTime: string;
  items: ItemDTO[];
  changes: ChangeLogDTO[];
  preferences: PreferencesDTO | null;
  memory: MemoryFactDTO[];
}
