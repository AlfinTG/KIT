import { DateTime } from 'luxon';

export interface Slot {
  start: string;
  end: string;
  /** Minutes of room left in the gap beyond the requested duration */
  slackMinutes: number;
}

export interface FreeSlotQuery {
  from: Date;
  to: Date;
  durationMinutes: number;
  zone: string;
  /** Wall-clock window per day, e.g. 09:00–18:00 */
  dayWindowStart: string;
  dayWindowEnd: string;
  /** Optional narrower preference, e.g. focus 09:00–12:00 */
  preferredStart?: string | null;
  preferredEnd?: string | null;
  bufferMin: number;
  limit?: number;
  /** Reject slots before this instant (usually "now") */
  notBefore?: Date;
}

/**
 * Turns free gaps into user-facing candidate slots, one set per calendar day.
 * Gaps are split at midnight so a slot never spans two days (a meeting that
 * crosses midnight is never what someone means by "an hour free tomorrow").
 */
export function slotsFromGaps(
  gaps: { start: Date; end: Date }[],
  query: FreeSlotQuery,
): Slot[] {
  const {
    durationMinutes: dur,
    zone,
    dayWindowStart,
    dayWindowEnd,
    preferredStart,
    preferredEnd,
    limit = 10,
    notBefore,
  } = query;

  const [dsH, dsM] = dayWindowStart.split(':').map(Number);
  const [deH, deM] = dayWindowEnd.split(':').map(Number);
  const [psH, psM] = preferredStart ? preferredStart.split(':').map(Number) : [null, null];
  const [peH, peM] = preferredEnd ? preferredEnd.split(':').map(Number) : [null, null];

  const out: Slot[] = [];

  for (const gap of gaps) {
    let cursor = DateTime.fromJSDate(gap.start, { zone });
    const gapEnd = DateTime.fromJSDate(gap.end, { zone });

    while (cursor < gapEnd) {
      const dayStart = cursor.startOf('day').set({ hour: dsH ?? 0, minute: dsM ?? 0, second: 0, millisecond: 0 });
      const dayEnd = cursor.startOf('day').set({ hour: deH ?? 23, minute: deM ?? 59, second: 0, millisecond: 0 });

      let usableStart = cursor > dayStart ? cursor : dayStart;
      let usableEnd = gapEnd < dayEnd ? gapEnd : dayEnd;

      if (preferredStart && preferredEnd && psH !== null && peH !== null) {
        const prefStart = cursor.startOf('day').set({ hour: psH, minute: psM ?? 0, second: 0, millisecond: 0 });
        const prefEnd = cursor.startOf('day').set({ hour: peH, minute: peM ?? 0, second: 0, millisecond: 0 });
        if (usableStart >= prefEnd) {
          // The preferred window is already behind us today; try tomorrow's.
          cursor = cursor.startOf('day').plus({ days: 1 }).set({ hour: dsH ?? 0, minute: dsM ?? 0 });
          continue;
        }
        if (usableStart < prefStart) usableStart = prefStart;
        if (usableEnd > prefEnd) usableEnd = prefEnd;
      }

      const earliest = notBefore ? DateTime.fromJSDate(notBefore, { zone }) : null;
      const startOk = earliest && usableStart < earliest ? earliest : usableStart;

      if (usableEnd.diff(startOk, 'minutes').minutes >= dur) {
        out.push({
          start: startOk.toUTC().toISO()!,
          end: startOk.plus({ minutes: dur }).toUTC().toISO()!,
          slackMinutes: Math.round(usableEnd.diff(startOk.plus({ minutes: dur }), 'minutes').minutes),
        });
        if (out.length >= limit) return out;
      }
      cursor = cursor.startOf('day').plus({ days: 1 }).set({ hour: dsH ?? 0, minute: dsM ?? 0 });
    }
  }

  return out;
}

/** Per-day wall-clock windows covering `[from, to]`. */
export function dayWindows(from: Date, to: Date, zone: string): { start: Date; end: Date }[] {
  const out: { start: Date; end: Date }[] = [];
  let day = DateTime.fromJSDate(from, { zone }).startOf('day');
  const last = DateTime.fromJSDate(to, { zone }).startOf('day');
  let guard = 0;
  while (day <= last && guard++ < 400) {
    const start = day > DateTime.fromJSDate(from, { zone }) ? day : DateTime.fromJSDate(from, { zone });
    const end = day.endOf('day') < DateTime.fromJSDate(to, { zone }) ? day.endOf('day') : DateTime.fromJSDate(to, { zone });
    if (end > start) out.push({ start: start.toJSDate(), end: end.toJSDate() });
    day = day.plus({ days: 1 });
  }
  return out;
}
