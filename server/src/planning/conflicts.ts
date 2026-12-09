import type { Item } from '@prisma/client';
import { prisma } from '../db.js';
import { expandRecurrence } from './recurrence.js';

export interface BusyBlock {
  itemId: string;
  title: string;
  type: string;
  start: Date;
  end: Date;
  /** True when this block came from expanding a recurring series */
  recurring: boolean;
}

function durationOf(item: Item): number {
  if (item.startUtc && item.endUtc) return item.endUtc.getTime() - item.startUtc.getTime();
  // A task without an explicit end still occupies its estimate.
  if (item.estimatedMinutes) return item.estimatedMinutes * 60_000;
  return 30 * 60_000;
}

/**
 * Everything that occupies time in `[from, to]`: fixed events, planned tasks and
 * expanded recurrences. Cancelled/done items never block.
 */
export async function busyBlocks(
  userId: string,
  from: Date,
  to: Date,
  zone: string,
  opts: { excludeItemId?: string } = {},
): Promise<BusyBlock[]> {
  const items = await prisma.item.findMany({
    where: {
      userId,
      status: 'pending',
      type: { in: ['event', 'task'] },
      // A tombstoned item must not block time for planner or free-slot search.
      deletedAt: null,
      ...(opts.excludeItemId ? { id: { not: opts.excludeItemId } } : {}),
      OR: [
        { startUtc: { gte: from, lte: to } },
        { endUtc: { gte: from, lte: to } },
        { startUtc: { lte: from }, endUtc: { gte: to } },
        { recurrenceRule: { not: null } },
      ],
    },
  });

  const blocks: BusyBlock[] = [];
  for (const item of items) {
    if (item.recurrenceRule && item.startUtc) {
      const occ = expandRecurrence({
        rule: item.recurrenceRule,
        dtstart: item.startUtc,
        durationMs: durationOf(item),
        zone,
        exdates: item.exdate ? item.exdate.split(',') : [],
        from,
        to,
      });
      for (const o of occ) {
        blocks.push({ itemId: item.id, title: item.title, type: item.type, start: o.start, end: o.end, recurring: true });
      }
      continue;
    }
    if (!item.startUtc) continue;
    const end = item.endUtc ?? new Date(item.startUtc.getTime() + durationOf(item));
    blocks.push({ itemId: item.id, title: item.title, type: item.type, start: item.startUtc, end, recurring: false });
  }

  return blocks.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export interface Conflict {
  itemId: string;
  title: string;
  start: string;
  end: string;
  overlapMinutes: number;
}

/**
 * Overlap test with a symmetric travel/break buffer. Touching endpoints are fine;
 * anything closer than `bufferMin` counts as a conflict because a real PA plans
 * for the walk between rooms.
 */
export function detectConflicts(
  proposed: { start: Date; end: Date },
  blocks: BusyBlock[],
  bufferMin: number,
): Conflict[] {
  const buf = bufferMin * 60_000;
  const pStart = proposed.start.getTime() - buf;
  const pEnd = proposed.end.getTime() + buf;

  const out: Conflict[] = [];
  for (const b of blocks) {
    const bStart = b.start.getTime();
    const bEnd = b.end.getTime();
    if (pStart < bEnd && bStart < pEnd) {
      const overlapMs = Math.min(pEnd, bEnd) - Math.max(pStart, bStart);
      out.push({
        itemId: b.itemId,
        title: b.title,
        start: b.start.toISOString(),
        end: b.end.toISOString(),
        overlapMinutes: Math.max(0, Math.round(overlapMs / 60_000)),
      });
    }
  }
  return out;
}

/** Free gaps inside `window`, after subtracting busy blocks and buffer. */
export function subtractBusy(
  window: { start: Date; end: Date },
  blocks: BusyBlock[],
  bufferMin: number,
): { start: Date; end: Date }[] {
  const buf = bufferMin * 60_000;
  const busy = blocks
    .map((b) => ({ start: b.start.getTime() - buf, end: b.end.getTime() + buf }))
    .sort((a, b) => a.start - b.start);

  const gaps: { start: Date; end: Date }[] = [];
  let cursor = window.start.getTime();

  for (const b of busy) {
    if (b.end <= cursor) continue;
    if (b.start > cursor) gaps.push({ start: new Date(cursor), end: new Date(Math.min(b.start, window.end.getTime())) });
    cursor = Math.max(cursor, b.end);
    if (cursor >= window.end.getTime()) break;
  }
  if (cursor < window.end.getTime()) gaps.push({ start: new Date(cursor), end: window.end });

  return gaps.filter((g) => g.end.getTime() > g.start.getTime());
}
