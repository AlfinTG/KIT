import { DateTime } from 'luxon';

/**
 * Every datetime in the DB is a UTC Date. User-facing reasoning happens in the
 * user's IANA zone via Luxon, then is converted back to UTC at the boundary.
 */
export function toUTC(dt: DateTime): Date {
  return dt.toUTC().toJSDate();
}

export function utcISO(dt: DateTime): string {
  return dt.toUTC().toISO({ suppressMilliseconds: true }) ?? dt.toUTC().toISO()!;
}

/** Parses an ISO string (with or without offset) into a zoned DateTime. */
export function parseISO(text: string, zone: string): DateTime {
  const dt = DateTime.fromISO(text, { zone, setZone: true });
  if (!dt.isValid) throw new Error(`Invalid ISO datetime: ${text}`);
  return dt.setZone(zone);
}

/** Combines a Luxon zone with an `HH:MM` clock time on the given calendar day. */
export function atClock(date: DateTime, clock: string): DateTime {
  const [h, m] = clock.split(':').map(Number);
  return date.set({ hour: h ?? 0, minute: m ?? 0, second: 0, millisecond: 0 });
}

export function startOfDay(dt: DateTime): DateTime {
  return dt.startOf('day');
}

export function endOfDay(dt: DateTime): DateTime {
  return dt.endOf('day');
}

/** Inclusive day range covering `[from, to]` in the given zone. */
export function dayRange(dayIsoDate: string, zone: string): { start: DateTime; end: DateTime } {
  const day = DateTime.fromISO(dayIsoDate, { zone }).startOf('day');
  return { start: day, end: day.endOf('day') };
}

/** True when the two intervals overlap (touching endpoints are allowed). */
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Expands a conflict window by a buffer in minutes on each side. */
export function withBuffer(start: Date, end: Date, bufferMin: number): { start: Date; end: Date } {
  return {
    start: new Date(start.getTime() - bufferMin * 60_000),
    end: new Date(end.getTime() + bufferMin * 60_000),
  };
}

/** True if `time` (HH:MM in zone) falls inside the DND window, supporting overnight ranges. */
export function isWithinDND(
  when: DateTime,
  dndStart: string | null,
  dndEnd: string | null,
): boolean {
  if (!dndStart || !dndEnd || dndStart === dndEnd) return false;
  const minutes = when.hour * 60 + when.minute;
  const [sh, sm] = dndStart.split(':').map(Number);
  const [eh, em] = dndEnd.split(':').map(Number);
  const start = (sh ?? 0) * 60 + (sm ?? 0);
  const end = (eh ?? 0) * 60 + (em ?? 0);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** Formats a datetime for speech/UI: "Tue 10 Dec, 3:00 PM". */
export function humanFormat(dt: DateTime, locale = 'en-US'): string {
  return dt.toLocaleString({ weekday: 'short', day: 'numeric', month: 'short' }) +
    ', ' +
    dt.toLocaleString(DateTime.TIME_SIMPLE, { locale });
}
