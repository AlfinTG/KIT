import type { Item, Reminder } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { humanFormat } from '../lib/dates.js';
import { createItem, deleteItem, setStatus, updateItem, toItemDTO } from '../modules/items/service.js';
import { undoLastChange } from '../modules/changes/service.js';
import { upsertMemory } from '../modules/memory/service.js';
import { getPreferences } from '../modules/preferences/service.js';
import { busyBlocks, detectConflicts } from '../planning/conflicts.js';
import { expandRecurrence, isValidRecurrence } from '../planning/recurrence.js';
import { applyPlan, findFreeSlots, planRange } from '../planning/planner.js';
import { assertInterval, parseDate, parseInstant } from './validators/date.js';
import type { ToolCall } from '../providers/llm/types.js';
import { FINANCE_TOOL_NAMES, runFinanceTool } from './finance-tools.js';

export interface ToolContext {
  userId: string;
  /** IANA zone for all human-facing formatting and recurrence expansion */
  zone: string;
  conversationId: string;
  /** Stage mutations instead of applying them */
  preview: boolean;
}

export interface ToolOutcome {
  /** JSON returned to the model */
  data: unknown;
  error?: string;
  /** Set when a change was staged for confirmation */
  stagedActionId?: string;
  /** Human summary of a staged change */
  summary?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function buildReminders(start: Date | null, leads: unknown) {
  if (!Array.isArray(leads) || !start) return undefined;
  const minutes = leads.filter((l): l is number => typeof l === 'number');
  return minutes.map((m) => ({
    fireAtUtc: new Date(start.getTime() - m * 60_000).toISOString(),
    channel: 'both' as const,
  }));
}

function fmtRange(startIso: string, endIso: string | null, zone: string, locale: string): string {
  const s = DateTime.fromISO(startIso, { zone });
  const head = humanFormat(s, locale);
  if (!endIso) return head;
  const e = DateTime.fromISO(endIso, { zone });
  return `${head} – ${e.toLocaleString(DateTime.TIME_SIMPLE, { locale })}`;
}

/** Expands a recurring item into the occurrences that fall inside a window. */
function withOccurrences(item: Item & { reminders: Reminder[] }, from: Date, to: Date, zone: string) {
  if (!item.recurrenceRule || !item.startUtc) {
    return [{ item, startUtc: item.startUtc?.toISOString() ?? null, endUtc: item.endUtc?.toISOString() ?? null, recurring: false }];
  }
  const duration =
    item.endUtc && item.startUtc ? item.endUtc.getTime() - item.startUtc.getTime() : (item.estimatedMinutes ?? 60) * 60_000;
  const occ = expandRecurrence({
    rule: item.recurrenceRule,
    dtstart: item.startUtc,
    durationMs: duration,
    zone,
    exdates: item.exdate ? item.exdate.split(',') : [],
    from,
    to,
  });
  return occ.map((o) => ({ item, startUtc: o.start.toISOString(), endUtc: o.end.toISOString(), recurring: true }));
}

function scoreMatch(title: string, query: string): number {
  const t = title.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  if (t === q) return 100;
  if (t.includes(q)) return 80;
  const tokens = q.split(/\s+/).filter((w) => w.length > 1);
  if (tokens.length === 0) return 0;
  const hits = tokens.filter((w) => t.includes(w)).length;
  return Math.round((hits / tokens.length) * 60);
}

export async function executeTool(ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> {
  const args = call.arguments as Record<string, unknown>;

  if (args._raw !== undefined) {
    return { data: null, error: 'Tool arguments were not valid JSON. Re-send the call with a JSON object.' };
  }

  try {
    if (FINANCE_TOOL_NAMES.has(call.name)) {
      return await runFinanceTool(ctx, call.name, args);
    }

    switch (call.name) {
      case 'get_schedule':
        return await getSchedule(ctx, args);
      case 'search_items':
        return await searchItems(ctx, args);
      case 'create_event':
        return await createEvent(ctx, args);
      case 'create_task':
        return await createTask(ctx, args);
      case 'create_reminder':
        return await createReminder(ctx, args);
      case 'update_item':
        return await updateItemTool(ctx, args);
      case 'delete_item':
        return await deleteItemTool(ctx, args);
      case 'find_free_slots':
        return await freeSlots(ctx, args);
      case 'plan_range':
        return await planRangeTool(ctx, args);
      case 'apply_plan':
        return await applyPlanTool(ctx, args);
      case 'mark_complete':
        return await markComplete(ctx, args);
      case 'save_user_preference':
        return await savePreference(ctx, args);
      case 'get_user_preferences':
        return await userPreferences(ctx);
      case 'undo_last_change':
        return await undoTool(ctx, args);
      default:
        return { data: null, error: `Unknown tool "${call.name}". Use only the tools provided.` };
    }
  } catch (err) {
    // The model gets the message and can correct itself; the user never sees a stack trace.
    return { data: null, error: err instanceof Error ? err.message : 'Tool failed' };
  }
}

async function getSchedule(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const from = parseInstant(args.start_datetime, 'start_datetime', ctx.zone);
  const to = parseInstant(args.end_datetime, 'end_datetime', ctx.zone);
  if (to <= from) throw badRequest('end_datetime must be after start_datetime');
  if (to.getTime() - from.getTime() > 62 * 24 * 60 * 60 * 1000) throw badRequest('Ask for a window of 62 days or less');

  const types = Array.isArray(args.types) ? (args.types as string[]) : undefined;
  const includeCompleted = args.include_completed === true;

  const items = await prisma.item.findMany({
    where: {
      userId: ctx.userId,
      ...(types ? { type: { in: types } } : {}),
      ...(includeCompleted ? {} : { status: 'pending' }),
      OR: [
        { startUtc: { gte: from, lte: to } },
        { endUtc: { gte: from, lte: to } },
        { deadlineUtc: { gte: from, lte: to } },
        { recurrenceRule: { not: null } },
        { type: { in: ['note', 'task'] }, startUtc: null, deadlineUtc: null },
      ],
    },
    include: { reminders: true },
    orderBy: [{ startUtc: 'asc' }, { createdAt: 'asc' }],
  });

  const occurrences = items.flatMap((i) => withOccurrences(i, from, to, ctx.zone));
  const entries = occurrences
    .filter((o) => {
      if (!o.startUtc && !o.item.deadlineUtc) return true;
      const t = Date.parse(o.startUtc ?? o.item.deadlineUtc!.toISOString());
      return t >= from.getTime() - 1 && t <= to.getTime();
    })
    .map((o) => ({
      id: o.item.id,
      type: o.item.type,
      title: o.item.title,
      start: o.startUtc,
      end: o.endUtc,
      deadline: o.item.deadlineUtc?.toISOString() ?? null,
      recurring: o.recurring,
      status: o.item.status,
      priority: o.item.priority,
      location: o.item.location,
      estimated_minutes: o.item.estimatedMinutes,
      reminders: o.item.reminders.map((r) => r.fireAtUtc.toISOString()),
    }));

  return {
    data: {
      window: { from: from.toISOString(), to: to.toISOString(), timezone: ctx.zone },
      count: entries.length,
      items: entries,
    },
  };
}

async function searchItems(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const query = str(args.query);
  if (!query) throw badRequest('query is required');
  const limit = Math.min(num(args.limit) ?? 5, 20);

  const from = args.start_datetime ? parseInstant(args.start_datetime, 'start_datetime', ctx.zone) : null;
  const to = args.end_datetime ? parseInstant(args.end_datetime, 'end_datetime', ctx.zone) : null;

  const candidates = await prisma.item.findMany({
    where: {
      userId: ctx.userId,
      status: 'pending',
      ...(from && to
        ? { OR: [{ startUtc: { gte: from, lte: to } }, { deadlineUtc: { gte: from, lte: to } }, { recurrenceRule: { not: null } }] }
        : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  });

  const scored = candidates
    .map((item) => ({ item, score: scoreMatch(item.title, query) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || (b.item.startUtc?.getTime() ?? 0) - (a.item.startUtc?.getTime() ?? 0))
    .slice(0, limit);

  return {
    data: {
      query,
      matchCount: scored.length,
      matches: scored.map(({ item, score }) => ({
        id: item.id,
        title: item.title,
        type: item.type,
        score,
        start: item.startUtc?.toISOString() ?? null,
        end: item.endUtc?.toISOString() ?? null,
        deadline: item.deadlineUtc?.toISOString() ?? null,
        recurrence: item.recurrenceRule,
        local_time: item.startUtc ? humanFormat(DateTime.fromJSDate(item.startUtc, { zone: ctx.zone })) : null,
      })),
      hint:
        scored.length === 0
          ? 'No match. Ask the user which item they mean instead of guessing.'
          : scored.length > 1 && scored[0]!.score - scored[1]!.score < 15
            ? 'Matches are close. Ask which one the user means.'
            : undefined,
    },
  };
}

async function stageOrApply(
  ctx: ToolContext,
  toolName: string,
  args: Record<string, unknown>,
  summary: string,
): Promise<ToolOutcome> {
  if (!ctx.preview) return { data: { staged: false }, summary };

  const action = await prisma.pendingAction.create({
    data: { userId: ctx.userId, conversationId: ctx.conversationId, toolName, argsJson: JSON.stringify(args), summary },
  });
  return {
    data: { staged: true, action_id: action.id, summary },
    stagedActionId: action.id,
    summary,
  };
}

async function createEvent(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const title = str(args.title);
  if (!title) throw badRequest('title is required');
  const start = parseInstant(args.start_datetime, 'start_datetime', ctx.zone);
  const end = parseInstant(args.end_datetime, 'end_datetime', ctx.zone);
  assertInterval(start, end);

  const rule = str(args.recurrence_rule);
  if (rule && !isValidRecurrence(rule)) throw badRequest(`Invalid recurrence rule: ${rule}`);

  if (args.allow_conflict !== true) {
    const prefs = await prisma.preferences.findUnique({ where: { userId: ctx.userId } });
    const blocks = await busyBlocks(ctx.userId, new Date(start.getTime() - 3600_000), new Date(end.getTime() + 3600_000), ctx.zone);
    const conflicts = detectConflicts({ start, end }, blocks, prefs?.defaultBufferMin ?? 0);
    if (conflicts.length > 0) {
      return {
        data: {
          conflict: true,
          conflicts,
          instruction:
            'Do NOT create it yet. Tell the user what overlaps and offer 2 concrete alternatives (a free slot the same day, or another day). Call find_free_slots to get them.',
        },
        error: `Conflicts with ${conflicts.map((c) => `"${c.title}"`).join(', ')}`,
      };
    }
  }

  const reminders = buildReminders(start, args.reminder_lead_minutes);
  const summary = `Add event: ${title} — ${fmtRange(start.toISOString(), end.toISOString(), ctx.zone, 'en-US')}`;

  const staged = await stageOrApply(ctx, 'create_event', args, summary);
  if (ctx.preview) return staged;

  const item = await createItem(
    ctx.userId,
    {
      type: 'event',
      title,
      startUtc: start.toISOString(),
      endUtc: end.toISOString(),
      location: str(args.location) ?? null,
      notes: str(args.notes) ?? null,
      recurrenceRule: rule ?? null,
      priority: (str(args.priority) as 'low' | 'medium' | 'high' | 'urgent' | undefined) ?? 'medium',
      category: str(args.category) ?? null,
      createdBy: 'ai',
      ...(reminders ? { reminders } : {}),
    },
    'voice',
  );
  return { data: { created: item, summary }, summary };
}

async function createTask(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const title = str(args.title);
  if (!title) throw badRequest('title is required');
  const deadline = args.deadline_datetime ? parseInstant(args.deadline_datetime, 'deadline_datetime', ctx.zone) : null;
  const estimate = num(args.estimated_minutes) ?? null;
  if (estimate !== null && (estimate < 1 || estimate > 1440)) throw badRequest('estimated_minutes must be 1–1440');

  const summary = deadline
    ? `Add task: ${title} — due ${humanFormat(DateTime.fromJSDate(deadline, { zone: ctx.zone }))}`
    : `Add task: ${title}${estimate ? ` (${estimate} min)` : ''}`;

  const staged = await stageOrApply(ctx, 'create_task', args, summary);
  if (ctx.preview) return staged;

  const item = await createItem(
    ctx.userId,
    {
      type: 'task',
      title,
      deadlineUtc: deadline?.toISOString() ?? null,
      estimatedMinutes: estimate,
      priority: (str(args.priority) as 'low' | 'medium' | 'high' | 'urgent' | undefined) ?? 'medium',
      notes: str(args.notes) ?? null,
      createdBy: 'ai',
    },
    'voice',
  );
  return { data: { created: item, summary }, summary };
}

async function createReminder(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const text = str(args.text);
  if (!text) throw badRequest('text is required');
  const at = parseInstant(args.datetime, 'datetime', ctx.zone);
  const summary = `Reminder: ${text} — ${humanFormat(DateTime.fromJSDate(at, { zone: ctx.zone }))}`;

  const staged = await stageOrApply(ctx, 'create_reminder', args, summary);
  if (ctx.preview) return staged;

  const item = await createItem(
    ctx.userId,
    {
      type: 'reminder',
      title: text,
      startUtc: at.toISOString(),
      priority: (str(args.priority) as 'low' | 'medium' | 'high' | 'urgent' | undefined) ?? 'medium',
      createdBy: 'ai',
      reminders: [{ fireAtUtc: at.toISOString(), channel: 'both' }],
    },
    'voice',
  );
  return { data: { created: item, summary }, summary };
}

async function updateItemTool(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const itemId = str(args.item_id);
  if (!itemId) throw badRequest('item_id is required');
  const existing = await prisma.item.findFirst({ where: { id: itemId, userId: ctx.userId }, include: { reminders: true } });
  if (!existing) throw badRequest(`No item with id ${itemId} belongs to this user`);

  const start = args.start_datetime !== undefined ? (args.start_datetime === null ? null : parseInstant(args.start_datetime, 'start_datetime', ctx.zone)) : existing.startUtc;
  const end = args.end_datetime !== undefined ? (args.end_datetime === null ? null : parseInstant(args.end_datetime, 'end_datetime', ctx.zone)) : existing.endUtc;
  if (start && end) assertInterval(start, end);

  if (start && args.allow_conflict !== true) {
    const prefs = await prisma.preferences.findUnique({ where: { userId: ctx.userId } });
    const blocks = await busyBlocks(ctx.userId, new Date(start.getTime() - 3600_000), new Date((end ?? start).getTime() + 3600_000), ctx.zone, {
      excludeItemId: itemId,
    });
    const conflicts = detectConflicts({ start, end: end ?? new Date(start.getTime() + 30 * 60_000) }, blocks, prefs?.defaultBufferMin ?? 0);
    if (conflicts.length > 0) {
      return {
        data: { conflict: true, conflicts, instruction: 'Tell the user about the overlap and offer alternatives before moving it.' },
        error: `Conflicts with ${conflicts.map((c) => `"${c.title}"`).join(', ')}`,
      };
    }
  }

  const reminders = buildReminders(start, args.reminder_lead_minutes);
  const summary = `Update "${existing.title}" — ${fmtRange((start ?? new Date()).toISOString(), end?.toISOString() ?? null, ctx.zone, 'en-US')}`;

  const staged = await stageOrApply(ctx, 'update_item', args, summary);
  if (ctx.preview) return staged;

  const item = await updateItem(
    ctx.userId,
    itemId,
    {
      ...(str(args.title) !== undefined ? { title: str(args.title) } : {}),
      ...(args.start_datetime !== undefined ? { startUtc: start?.toISOString() ?? null } : {}),
      ...(args.end_datetime !== undefined ? { endUtc: end?.toISOString() ?? null } : {}),
      ...(args.deadline_datetime !== undefined
        ? { deadlineUtc: args.deadline_datetime === null ? null : parseInstant(args.deadline_datetime, 'deadline_datetime', ctx.zone).toISOString() }
        : {}),
      ...(str(args.notes) !== undefined ? { notes: str(args.notes) } : {}),
      ...(str(args.location) !== undefined ? { location: str(args.location) } : {}),
      ...(num(args.estimated_minutes) !== undefined ? { estimatedMinutes: num(args.estimated_minutes) } : {}),
      ...(str(args.priority) !== undefined ? { priority: str(args.priority) as 'low' | 'medium' | 'high' | 'urgent' } : {}),
      ...(str(args.category) !== undefined ? { category: str(args.category) } : {}),
      ...(str(args.status) !== undefined ? { status: str(args.status) as 'pending' | 'done' | 'cancelled' } : {}),
      ...(reminders ? { reminders } : {}),
    },
    'voice',
  );
  return { data: { updated: item, summary }, summary };
}

async function deleteItemTool(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const itemId = str(args.item_id);
  if (!itemId) throw badRequest('item_id is required');
  const existing = await prisma.item.findFirst({ where: { id: itemId, userId: ctx.userId } });
  if (!existing) throw badRequest(`No item with id ${itemId}`);

  const scope = (str(args.scope) ?? 'all') as 'this' | 'this_and_future' | 'all';
  const summary = `Delete "${existing.title}"${scope === 'this' ? ' (this occurrence)' : ''}`;

  const staged = await stageOrApply(ctx, 'delete_item', { ...args, scope }, summary);
  if (ctx.preview) return staged;

  await deleteItem(ctx.userId, itemId, scope, 'voice');
  return { data: { deleted: itemId, scope, summary }, summary };
}

async function freeSlots(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const from = parseInstant(args.start_datetime, 'start_datetime', ctx.zone);
  const to = parseInstant(args.end_datetime, 'end_datetime', ctx.zone);
  if (to <= from) throw badRequest('end_datetime must be after start_datetime');
  const duration = num(args.duration_minutes);
  if (!duration) throw badRequest('duration_minutes is required');

  const slots = await findFreeSlots(ctx.userId, {
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
    durationMinutes: duration,
    zone: ctx.zone,
    preferredStart: str(args.preferred_start) ?? null,
    preferredEnd: str(args.preferred_end) ?? null,
    limit: num(args.limit) ?? 5,
  });

  return {
    data: {
      duration_minutes: duration,
      slotCount: slots.length,
      slots,
      ...(slots.length === 0 ? { note: 'No gap that long. Offer a shorter session or a later date.' } : {}),
    },
  };
}

async function planRangeTool(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const start = parseDate(args.start_date, 'start_date', ctx.zone);
  const end = args.end_date ? parseDate(args.end_date, 'end_date', ctx.zone) : start;
  if (end < start) throw badRequest('end_date must not be before start_date');

  const plan = await planRange(ctx.userId, start.toISODate()!, end.toISODate()!, ctx.zone);

  if (ctx.preview) {
    const summary = `Plan ${plan.blocks.length} block${plan.blocks.length === 1 ? '' : 's'}`;
    const staged = await stageOrApply(ctx, 'apply_plan', { plan_id: plan.planId }, summary);
    return { data: { plan, stagedActionId: staged.stagedActionId, staged: ctx.preview }, stagedActionId: staged.stagedActionId, summary };
  }
  return { data: { plan } };
}

async function applyPlanTool(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const planId = str(args.plan_id);
  if (!planId) throw badRequest('plan_id is required');
  const summary = 'Apply the plan';
  const staged = await stageOrApply(ctx, 'apply_plan', { plan_id: planId }, summary);
  if (ctx.preview) return staged;
  const result = await applyPlan(ctx.userId, planId);
  return { data: { ...result, summary: `Applied ${result.applied} block${result.applied === 1 ? '' : 's'}` }, summary };
}

async function markComplete(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const itemId = str(args.item_id);
  if (!itemId) throw badRequest('item_id is required');
  const existing = await prisma.item.findFirst({ where: { id: itemId, userId: ctx.userId } });
  if (!existing) throw badRequest(`No item with id ${itemId}`);
  const summary = `Mark "${existing.title}" done`;

  const staged = await stageOrApply(ctx, 'mark_complete', { item_id: itemId }, summary);
  if (ctx.preview) return staged;

  await setStatus(ctx.userId, itemId, 'done', 'voice');
  return { data: { completed: itemId, summary }, summary };
}

async function savePreference(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const key = str(args.key);
  const value = str(args.value);
  if (!key || !value) throw badRequest('key and value are required');
  const summary = `Remember: ${key.replace(/_/g, ' ')} — ${value}`;

  const staged = await stageOrApply(ctx, 'save_user_preference', { key, value }, summary);
  if (ctx.preview) return staged;

  const fact = await upsertMemory(ctx.userId, { key, value, source: 'conversation' });
  return { data: { saved: fact }, summary };
}

async function userPreferences(ctx: ToolContext): Promise<ToolOutcome> {
  const [prefs, memory] = await Promise.all([
    getPreferences(ctx.userId),
    prisma.memoryFact.findMany({ where: { userId: ctx.userId }, orderBy: { createdAt: 'asc' } }),
  ]);
  return { data: { preferences: prefs, memory: memory.map((m) => ({ key: m.key, value: m.value })), timezone: ctx.zone } };
}

async function undoTool(ctx: ToolContext, _args: Record<string, unknown>): Promise<ToolOutcome> {
  const result = await undoLastChange(ctx.userId);
  return { data: { undone: result.message }, summary: result.message };
}

/** Human-readable one-liner for a staged action, used by the preview card. */
export async function applyPendingActions(
  userId: string,
  conversationId: string,
  actionIds?: string[],
): Promise<{ applied: number; summaries: string[]; itemIds: string[] }> {
  const actions = await prisma.pendingAction.findMany({
    where: {
      userId,
      conversationId,
      ...(actionIds && actionIds.length > 0 ? { id: { in: actionIds } } : {}),
    },
    orderBy: { createdAt: 'asc' },
  });

  const summaries: string[] = [];
  const itemIds: string[] = [];
  const zone = (await prisma.user.findUnique({ where: { id: userId } }))?.timezone ?? 'UTC';

  for (const action of actions) {
    const args = JSON.parse(action.argsJson) as Record<string, unknown>;
    const ctx: ToolContext = { userId, conversationId, zone, preview: false };
    const outcome = await executeTool(ctx, { id: action.id, name: action.toolName, arguments: args });
    if (outcome.error) {
      throw badRequest(`Could not apply "${action.summary}": ${outcome.error}`);
    }
    summaries.push(action.summary);
    const created = (outcome.data as { created?: { id: string } } | null)?.created;
    if (created?.id) itemIds.push(created.id);
  }

  await prisma.pendingAction.deleteMany({ where: { userId, conversationId } });
  return { applied: actions.length, summaries, itemIds };
}
