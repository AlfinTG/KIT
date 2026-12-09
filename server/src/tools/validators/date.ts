import { DateTime } from 'luxon';
import { badRequest } from '../../lib/errors.js';

export const MIN_YEAR = 1970;
export const MAX_YEAR = 2200;
export const MAX_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Normalises a model-produced datetime into a UTC instant.
 *
 * Rules that exist because models get them wrong:
 * - A datetime MUST carry an explicit offset. Silently interpreting a bare local
 *   time in the server's zone is the single most common way a schedule drifts.
 * - A bare date is allowed (people say "on the 5th") and anchors to 09:00 local,
 *   which is a sane morning start rather than midnight-UTC-of-the-wrong-day.
 * - Absurd years are rejected so a hallucinated "0202-05-01" cannot poison the DB.
 */
export function parseInstant(value: unknown, field: string, zone = 'UTC'): Date {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(`${field} must be an ISO 8601 datetime string`);
  }
  const text = value.trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = DateTime.fromISO(text, { zone });
    if (!dt.isValid) throw badRequest(`${field} is not a valid date: ${text}`);
    assertPlausibleYear(dt, field);
    return dt.set({ hour: 9, minute: 0, second: 0, millisecond: 0 }).toUTC().toJSDate();
  }

  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/.test(text);
  if (!hasOffset) {
    throw badRequest(
      `${field} must include a UTC offset (e.g. 2026-12-10T15:00:00+00:00). Convert the user's local time first.`,
    );
  }

  const dt = DateTime.fromISO(text, { setZone: true });
  if (!dt.isValid) throw badRequest(`${field} is not a valid datetime: ${text}`);
  assertPlausibleYear(dt, field);
  return dt.toUTC().toJSDate();
}

export function parseDate(value: unknown, field: string, zone = 'UTC'): DateTime {
  if (typeof value !== 'string') throw badRequest(`${field} must be YYYY-MM-DD`);
  const dt = DateTime.fromISO(value, { zone });
  if (!dt.isValid) throw badRequest(`${field} is not a valid date: ${value}`);
  assertPlausibleYear(dt, field);
  return dt;
}

export function assertInterval(start: Date, end: Date): void {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw badRequest('Invalid datetime');
  if (end <= start) throw badRequest('End must be after start');
  if (end.getTime() - start.getTime() > MAX_INTERVAL_MS) throw badRequest('That block is longer than 7 days');
}

function assertPlausibleYear(dt: DateTime, field: string): void {
  if (dt.year < MIN_YEAR || dt.year > MAX_YEAR) {
    throw badRequest(`${field} is not a plausible date (year ${dt.year})`);
  }
}
