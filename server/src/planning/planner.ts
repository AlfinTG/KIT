import { randomUUID } from 'node:crypto';
import type { Item, Preferences } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { recordChange } from '../modules/changes/service.js';
import { rescheduleReminders } from '../modules/notifications/reminder-service.js';
import { toItemDTO } from '../modules/items/service.js';
import { busyBlocks, detectConflicts, subtractBusy, type BusyBlock } from './conflicts.js';
import { dayWindows, slotsFromGaps } from './free-slots.js';

export interface PlanBlock {
  /** Existing item being scheduled, or null for a brand new suggestion */
  itemId: string | null;
  title: string;
  type: string;
  startUtc: string;
  endUtc: string;
  reason: string;
}

export interface GeneratedPlan {
  planId: string;
  dayStartIso: string;
  dayEndIso: string;
  blocks: PlanBlock[];
  unplaced: { itemId: string; title: string; reason: string }[];
  notes: string[];
}

const PRIORITY_WEIGHT: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/** In-memory plan cache: apply_plan() needs the staged result. Bounded and TTL'd. */
const plans = new Map<string, { plan: GeneratedPlan; createdAt: number }>();
const PLAN_TTL_MS = 30 * 60_000;

export function getPlan(planId: string): GeneratedPlan | null {
  const entry = plans.get(planId);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > PLAN_TTL_MS) {
    plans.delete(planId);
    return null;
  }
  return entry.plan;
}

export function storePlan(plan: Omit<GeneratedPlan, 'planId'>): GeneratedPlan {
  for (const [id, v] of plans) if (Date.now() - v.createdAt > PLAN_TTL_MS) plans.delete(id);
  const full: GeneratedPlan = { ...plan, planId: randomUUID() };
  plans.set(full.planId, { plan: full, createdAt: Date.now() });
  return full;
}

function priorityOf(item: Item): number {
  return PRIORITY_WEIGHT[item.priority] ?? 2;
}

async function loadInputs(userId: string, from: Date, to: Date, zone: string) {
  const [prefs, events, tasks] = await Promise.all([
    prisma.preferences.findUnique({ where: { userId } }),
    prisma.item.findMany({
      where: {
        userId,
        status: 'pending',
        type: 'event',
        deletedAt: null,
        OR: [{ startUtc: { gte: from, lte: to } }, { recurrenceRule: { not: null } }],
      },
      include: { reminders: true },
    }),
    prisma.item.findMany({
      where: {
        userId,
        status: 'pending',
        type: 'task',
        deletedAt: null,
        OR: [{ startUtc: null }, { startUtc: { gte: from, lte: to } }],
      },
    }),
  ]);
  return { prefs, events, tasks, blocks: await busyBlocks(userId, from, to, zone) };
}

/**
 * Builds a time-blocked plan for one day. Fixed events stay put; unscheduled tasks
 * are placed into free time ordered by priority then deadline. Nothing is written —
 * apply_plan() commits, and every block keeps a human reason so the preview card
 * can explain itself.
 */
export async function planDay(userId: string, dayIso: string, zone: string): Promise<GeneratedPlan> {
  const day = DateTime.fromISO(dayIso, { zone });
  if (!day.isValid) throw new Error(`Invalid date: ${dayIso}`);
  return planRange(userId, dayIso, dayIso, zone);
}

export async function planRange(
  userId: string,
  startIso: string,
  endIso: string,
  zone: string,
): Promise<GeneratedPlan> {
  const startDay = DateTime.fromISO(startIso, { zone }).startOf('day');
  const endDay = DateTime.fromISO(endIso, { zone }).endOf('day');
  if (!startDay.isValid || !endDay.isValid) throw new Error('Invalid planning range');
  if (endDay < startDay) throw new Error('Plan end must be after start');
  if (endDay.diff(startDay, 'days').days > 31) throw new Error('Plans are limited to 31 days');

  const from = startDay.toUTC().toJSDate();
  const to = endDay.toUTC().toJSDate();
  const { prefs, tasks, blocks } = await loadInputs(userId, from, to, zone);

  const effectivePrefs: Preferences = prefs ?? {
    userId,
    wakeTime: '07:00',
    sleepTime: '23:00',
    workHoursStart: '09:00',
    workHoursEnd: '17:30',
    focusHoursStart: null,
    focusHoursEnd: null,
    defaultBufferMin: 10,
    defaultReminderEventMin: 15,
    defaultReminderTaskMin: 0,
    dndStart: null,
    dndEnd: null,
    briefingTime: '07:30',
    reviewTime: '20:00',
    voiceEnabled: true,
    autoConfirm: false,
    updatedAt: new Date(),
  };

  const now = new Date();
  const planBlocks: PlanBlock[] = [];
  const unplaced: GeneratedPlan['unplaced'] = [];

  // Tasks already given a time are fixed; only unscheduled ones are placed.
  const open = tasks
    .filter((t) => !t.startUtc)
    .sort((a, b) => priorityOf(a) - priorityOf(b) || deadlineMs(a) - deadlineMs(b));

  const placed = [...blocks];

  for (const task of open) {
    const estimate = task.estimatedMinutes ?? 30;
    const windows = dayWindows(from, to, zone);
    let found: { start: Date; end: Date } | null = null;

    for (const w of windows) {
      const gaps = subtractBusy(w, placed, effectivePrefs.defaultBufferMin);
      const slots = slotsFromGaps(gaps, {
        from,
        to,
        durationMinutes: estimate,
        zone,
        dayWindowStart: effectivePrefs.workHoursStart,
        dayWindowEnd: effectivePrefs.workHoursEnd,
        preferredStart: effectivePrefs.focusHoursStart,
        preferredEnd: effectivePrefs.focusHoursEnd,
        bufferMin: effectivePrefs.defaultBufferMin,
        notBefore: now,
        limit: 1,
      });
      const slot = slots[0];
      if (slot) {
        found = { start: new Date(slot.start), end: new Date(slot.end) };
        break;
      }
    }

    if (!found) {
      unplaced.push({ itemId: task.id, title: task.title, reason: 'No free time left before the range ends' });
      continue;
    }
    if (task.deadlineUtc && found.end > task.deadlineUtc) {
      unplaced.push({ itemId: task.id, title: task.title, reason: 'Only gap left is after its deadline' });
      continue;
    }

    planBlocks.push({
      itemId: task.id,
      title: task.title,
      type: 'task',
      startUtc: found.start.toISOString(),
      endUtc: found.end.toISOString(),
      reason:
        task.deadlineUtc
          ? `Fits before the ${task.priority} priority deadline`
          : `Placed in your ${effectivePrefs.workHoursStart}–${effectivePrefs.workHoursEnd} work window`,
    });
    placed.push({ itemId: task.id, title: task.title, type: 'task', start: found.start, end: found.end, recurring: false });
  }

  const notes: string[] = [];
  const conflictCount = planBlocks.filter((b) => b.type !== 'task').length;
  if (conflictCount > 0) notes.push(`${conflictCount} existing block${conflictCount === 1 ? '' : 's'} kept in place`);
  if (unplaced.length > 0) notes.push(`${unplaced.length} task${unplaced.length === 1 ? '' : 's'} could not be placed`);

  return storePlan({
    dayStartIso: startDay.toISO()!,
    dayEndIso: endDay.toISO()!,
    blocks: planBlocks.sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc)),
    unplaced,
    notes,
  });
}

function deadlineMs(item: Item): number {
  return item.deadlineUtc ? item.deadlineUtc.getTime() : Number.MAX_SAFE_INTEGER;
}

/** Free-slot search across a range, honouring the user's working hours. */
export async function findFreeSlots(
  userId: string,
  args: {
    fromIso: string;
    toIso: string;
    durationMinutes: number;
    zone: string;
    preferredStart?: string | null;
    preferredEnd?: string | null;
    limit?: number;
  },
) {
  const from = new Date(args.fromIso);
  const to = new Date(args.toIso);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error('Invalid date range');
  if (to <= from) throw new Error('Range end must be after start');

  const prefs = await prisma.preferences.findUnique({ where: { userId } });
  const blocks = await busyBlocks(userId, from, to, args.zone);
  const windows = dayWindows(from, to, args.zone);

  const all: ReturnType<typeof slotsFromGaps> = [];
  for (const w of windows) {
    const gaps = subtractBusy(w, blocks, prefs?.defaultBufferMin ?? 10);
    const slots = slotsFromGaps(gaps, {
      from,
      to,
      durationMinutes: args.durationMinutes,
      zone: args.zone,
      dayWindowStart: prefs?.workHoursStart ?? '09:00',
      dayWindowEnd: prefs?.workHoursEnd ?? '17:30',
      preferredStart: args.preferredStart ?? prefs?.focusHoursStart ?? null,
      preferredEnd: args.preferredEnd ?? prefs?.focusHoursEnd ?? null,
      bufferMin: prefs?.defaultBufferMin ?? 10,
      notBefore: new Date(),
      limit: args.limit ?? 10,
    });
    all.push(...slots);
    if (all.length >= (args.limit ?? 10)) break;
  }
  return all.slice(0, args.limit ?? 10);
}

export { detectConflicts, type BusyBlock };

/**
 * Commits a staged plan: tasks that already exist get their time set, blocks with
 * no item become new planned tasks. Existing fixed events in the plan are left
 * untouched — a plan never silently moves something the user committed to.
 */
export async function applyPlan(
  userId: string,
  planId: string,
): Promise<{ applied: number; skipped: number; itemIds: string[] }> {
  const plan = getPlan(planId);
  if (!plan) throw notFound('That plan has expired — ask me to plan again');

  const itemIds: string[] = [];
  let applied = 0;
  let skipped = 0;

  for (const block of plan.blocks) {
    if (block.type !== 'task') {
      skipped++;
      continue;
    }

    if (!block.itemId) {
      const created = await prisma.item.create({
        data: {
          userId,
          type: 'task',
          title: block.title,
          startUtc: new Date(block.startUtc),
          endUtc: new Date(block.endUtc),
          estimatedMinutes: Math.round((Date.parse(block.endUtc) - Date.parse(block.startUtc)) / 60_000),
          createdBy: 'ai',
        },
        include: { reminders: true },
      });
      await recordChange({ userId, itemId: created.id, action: 'plan', before: null, after: toItemDTO(created), source: 'voice' });
      itemIds.push(created.id);
      applied++;
      continue;
    }

    const existing = await prisma.item.findFirst({ where: { id: block.itemId, userId }, include: { reminders: true } });
    if (!existing) {
      skipped++;
      continue;
    }

    const updated = await prisma.item.update({
      where: { id: existing.id },
      data: { startUtc: new Date(block.startUtc), endUtc: new Date(block.endUtc) },
      include: { reminders: true },
    });
    await rescheduleReminders(userId, updated.id);
    await recordChange({ userId, itemId: updated.id, action: 'plan', before: toItemDTO(existing), after: toItemDTO(updated), source: 'voice' });
    itemIds.push(updated.id);
    applied++;
  }

  plans.delete(planId);

  if (applied === 0) throw badRequest('That plan had nothing to schedule');
  return { applied, skipped, itemIds };
}
