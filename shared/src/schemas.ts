import { z } from 'zod';
import { ITEM_TYPES, ITEM_STATUSES, PRIORITIES, RECURRENCE_SCOPES } from './types.js';

const isoDateTime = z.string().datetime({ offset: true });
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');

export const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(120),
  timezone: z.string().min(1).default('UTC'),
  locale: z.string().min(2).max(20).default('en-US'),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(1) });

export const googleLoginSchema = z.object({ idToken: z.string().min(1) });

export const reminderInputSchema = z.object({
  fireAtUtc: isoDateTime,
  channel: z.enum(['local', 'push', 'both']).default('both'),
});

export const itemCreateSchema = z
  .object({
    type: z.enum(ITEM_TYPES),
    title: z.string().min(1).max(300),
    notes: z.string().max(5000).nullable().optional(),
    startUtc: isoDateTime.nullable().optional(),
    endUtc: isoDateTime.nullable().optional(),
    allDay: z.boolean().optional(),
    deadlineUtc: isoDateTime.nullable().optional(),
    estimatedMinutes: z.number().int().min(1).max(24 * 60).nullable().optional(),
    priority: z.enum(PRIORITIES).optional(),
    status: z.enum(ITEM_STATUSES).optional(),
    category: z.string().max(60).nullable().optional(),
    location: z.string().max(300).nullable().optional(),
    recurrenceRule: z.string().max(500).nullable().optional(),
    reminders: z.array(reminderInputSchema).optional(),
    createdBy: z.enum(['ai', 'user']).optional(),
  })
  .refine((v) => !v.startUtc || !v.endUtc || Date.parse(v.endUtc) > Date.parse(v.startUtc), {
    message: 'endUtc must be after startUtc',
    path: ['endUtc'],
  });

export const itemUpdateSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  notes: z.string().max(5000).nullable().optional(),
  startUtc: isoDateTime.nullable().optional(),
  endUtc: isoDateTime.nullable().optional(),
  allDay: z.boolean().optional(),
  deadlineUtc: isoDateTime.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(24 * 60).nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(ITEM_STATUSES).optional(),
  category: z.string().max(60).nullable().optional(),
  location: z.string().max(300).nullable().optional(),
  recurrenceRule: z.string().max(500).nullable().optional(),
  reminders: z.array(reminderInputSchema).optional(),
});

export const itemScopeSchema = z.enum(RECURRENCE_SCOPES);

export const preferencesUpdateSchema = z.object({
  wakeTime: hhmm.optional(),
  sleepTime: hhmm.optional(),
  workHoursStart: hhmm.optional(),
  workHoursEnd: hhmm.optional(),
  focusHoursStart: hhmm.nullable().optional(),
  focusHoursEnd: hhmm.nullable().optional(),
  defaultBufferMin: z.number().int().min(0).max(180).optional(),
  defaultReminderEventMin: z.number().int().min(0).max(7 * 24 * 60).optional(),
  defaultReminderTaskMin: z.number().int().min(0).max(7 * 24 * 60).optional(),
  dndStart: hhmm.nullable().optional(),
  dndEnd: hhmm.nullable().optional(),
  briefingTime: hhmm.optional(),
  reviewTime: hhmm.optional(),
  voiceEnabled: z.boolean().optional(),
  autoConfirm: z.boolean().optional(),
  timezone: z.string().min(1).optional(),
  locale: z.string().min(2).max(20).optional(),
});

export const memoryFactCreateSchema = z.object({
  key: z.string().min(1).max(120),
  value: z.string().min(1).max(1000),
  source: z.enum(['onboarding', 'conversation', 'manual']).default('manual'),
});

export const memoryFactUpdateSchema = z.object({
  key: z.string().min(1).max(120).optional(),
  value: z.string().min(1).max(1000).optional(),
});

export const assistantMessageSchema = z.object({
  text: z.string().min(1).max(4000),
  conversationId: z.string().nullable().optional(),
  /** When true, stage changes as a proposal instead of applying them */
  preview: z.boolean().optional(),
  /** Client timezone override (defaults to the user profile) */
  timezone: z.string().optional(),
});

export const assistantConfirmSchema = z.object({
  conversationId: z.string().min(1),
  /** Ids of staged actions to apply; omitted = all */
  actionIds: z.array(z.string()).optional(),
});

export const pushTokenSchema = z.object({
  token: z.string().min(1).max(500),
  platform: z.enum(['ios', 'android', 'web']),
});

export const syncPullSchema = z.object({
  since: isoDateTime.optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ItemCreateInput = z.infer<typeof itemCreateSchema>;
export type ItemUpdateInput = z.infer<typeof itemUpdateSchema>;
export type PreferencesUpdateInput = z.infer<typeof preferencesUpdateSchema>;
export type AssistantMessageInput = z.infer<typeof assistantMessageSchema>;
