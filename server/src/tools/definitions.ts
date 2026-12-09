import type { ToolDefinition } from '../providers/llm/types.js';
import { FINANCE_TOOL_DEFINITIONS } from './finance-tools.js';

/**
 * The model can only touch the schedule through these tools. Every argument is
 * JSON Schema so providers validate/structure calls; the executor validates again
 * server-side, because a model is not a trusted client.
 */

const isoDatetime = {
  type: 'string',
  description: 'ISO 8601 datetime with offset, e.g. 2026-03-14T15:00:00+00:00. Always convert relative speech to absolute.',
};

const isoDate = { type: 'string', description: 'ISO date YYYY-MM-DD' };

const priorityEnum = { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] };

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'get_schedule',
    description:
      'Read the user\'s schedule in a time window. Call this before answering questions about what is happening, and before planning or moving things.',
    parameters: {
      type: 'object',
      properties: {
        start_datetime: isoDatetime,
        end_datetime: isoDatetime,
        types: {
          type: 'array',
          items: { type: 'string', enum: ['event', 'task', 'reminder', 'note'] },
          description: 'Omit for everything',
        },
        include_completed: { type: 'boolean', default: false },
      },
      required: ['start_datetime', 'end_datetime'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_items',
    description:
      'Fuzzy-search existing events/tasks by title to resolve references like "the call" or "gym". Returns candidates with ids, owners and times.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Title words, as the user said them' },
        start_datetime: { ...isoDatetime, description: 'Optional window start' },
        end_datetime: { ...isoDatetime, description: 'Optional window end' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_event',
    description: 'Create a fixed time block (meeting, class, appointment). Checks for conflicts first.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 300 },
        start_datetime: isoDatetime,
        end_datetime: isoDatetime,
        location: { type: 'string' },
        notes: { type: 'string' },
        recurrence_rule: {
          type: 'string',
          description: 'RFC 5545 RRULE without the prefix, e.g. FREQ=WEEKLY;BYDAY=MO,WE,FR',
        },
        reminder_lead_minutes: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 10080 },
          description: 'Minutes before start. Omit for the user default.',
        },
        priority: priorityEnum,
        category: { type: 'string' },
        allow_conflict: { type: 'boolean', description: 'Only true if the user explicitly accepted an overlap' },
      },
      required: ['title', 'start_datetime', 'end_datetime'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_task',
    description: 'Create a task: something to do, optionally with a deadline and estimate. It may be slotted into free time.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 300 },
        deadline_datetime: { ...isoDatetime, description: 'When it is due, if the user gave one' },
        estimated_minutes: { type: 'integer', minimum: 1, maximum: 1440 },
        priority: priorityEnum,
        preferred_time_window: {
          type: 'object',
          description: 'e.g. morning/afternoon, expressed in local wall clock',
          properties: { start: { type: 'string' }, end: { type: 'string' } },
          additionalProperties: false,
        },
        notes: { type: 'string' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_reminder',
    description: 'Create a one-off notification at a specific time ("remind me to pay rent on the 5th").',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 300 },
        datetime: isoDatetime,
        priority: priorityEnum,
      },
      required: ['text', 'datetime'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_item',
    description:
      'Change an existing item. Resolve the id with search_items/get_schedule first. Only send the fields that change.',
    parameters: {
      type: 'object',
      properties: {
        item_id: { type: 'string' },
        title: { type: 'string' },
        start_datetime: { ...isoDatetime, description: 'null clears it' },
        end_datetime: { ...isoDatetime, description: 'null clears it' },
        deadline_datetime: isoDatetime,
        notes: { type: 'string' },
        location: { type: 'string' },
        estimated_minutes: { type: 'integer', minimum: 1, maximum: 1440 },
        priority: priorityEnum,
        category: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'done', 'cancelled'] },
        reminder_lead_minutes: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 10080 },
          description: 'Replaces the reminder set when provided',
        },
        allow_conflict: { type: 'boolean' },
      },
      required: ['item_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_item',
    description: 'Delete an item or a recurring series. For recurring items, scope says what to remove.',
    parameters: {
      type: 'object',
      properties: {
        item_id: { type: 'string' },
        scope: { type: 'string', enum: ['this', 'this_and_future', 'all'], default: 'all' },
      },
      required: ['item_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_free_slots',
    description: 'Find gaps of at least N minutes in a range, respecting work hours, buffers and existing events.',
    parameters: {
      type: 'object',
      properties: {
        start_datetime: isoDatetime,
        end_datetime: isoDatetime,
        duration_minutes: { type: 'integer', minimum: 5, maximum: 1440 },
        preferred_start: { type: 'string', description: 'Optional local HH:MM preference, e.g. 13:00' },
        preferred_end: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['start_datetime', 'end_datetime', 'duration_minutes'],
      additionalProperties: false,
    },
  },
  {
    name: 'plan_range',
    description:
      'Build a proposed time-blocked plan for a day or range. Does not save anything; returns a plan_id and blocks for the user to confirm.',
    parameters: {
      type: 'object',
      properties: {
        start_date: isoDate,
        end_date: { ...isoDate, description: 'Omit to plan the single start date' },
      },
      required: ['start_date'],
      additionalProperties: false,
    },
  },
  {
    name: 'apply_plan',
    description: 'Commit a plan returned by plan_range, once the user has agreed to it.',
    parameters: {
      type: 'object',
      properties: { plan_id: { type: 'string' } },
      required: ['plan_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'mark_complete',
    description: 'Mark a task or event as done.',
    parameters: {
      type: 'object',
      properties: { item_id: { type: 'string' } },
      required: ['item_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_user_preference',
    description:
      'Store a stable fact about the user learned in conversation ("no meetings before 11"). Use short snake_case keys.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', minLength: 1, maxLength: 120 },
        value: { type: 'string', minLength: 1, maxLength: 1000 },
      },
      required: ['key', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_user_preferences',
    description: 'Read the user\'s settings and remembered facts before planning or answering preference questions.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'undo_last_change',
    description: 'Revert the last change made to the schedule. Use when the user says "undo" or "that was wrong".',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  ...FINANCE_TOOL_DEFINITIONS,
];

export const MUTATING_TOOLS = new Set([
  'create_event',
  'create_task',
  'create_reminder',
  'update_item',
  'delete_item',
  'apply_plan',
  'mark_complete',
  'save_user_preference',
  'undo_last_change',
  'add_transaction',
  'set_budget',
]);
