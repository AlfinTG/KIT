import { createRequire } from 'node:module';
import { DateTime } from 'luxon';
import type { RRule as RRuleInstance } from 'rrule';

// `rrule` is CommonJS. Named ESM imports work under vitest's transform but throw
// at runtime in Node, so we require it explicitly.
const require = createRequire(import.meta.url);
const { RRule, rrulestr } = require('rrule') as typeof import('rrule');

export interface Occurrence {
  start: Date;
  end: Date;
  /** ISO date (YYYY-MM-DD) in the user's zone — matches `Item.exdate` */
  localDate: string;
}

/**
 * rrule does arithmetic on "wall clock" dates. For a schedule, 7am must stay 7am
 * across a DST change, so we expand in floating time and re-anchor to the zone
 * afterwards. Treating the instants directly would drift by an hour twice a year.
 */
function toFloating(instant: Date, zone: string): Date {
  const dt = DateTime.fromJSDate(instant, { zone });
  return new Date(Date.UTC(dt.year, dt.month - 1, dt.day, dt.hour, dt.minute, dt.second));
}

function fromFloating(floating: Date, zone: string): DateTime {
  return DateTime.fromObject(
    {
      year: floating.getUTCFullYear(),
      month: floating.getUTCMonth() + 1,
      day: floating.getUTCDate(),
      hour: floating.getUTCHours(),
      minute: floating.getUTCMinutes(),
      second: floating.getUTCSeconds(),
    },
    { zone },
  );
}

export interface ExpandArgs {
  rule: string;
  /** UTC start of the first occurrence */
  dtstart: Date;
  /** Length of one occurrence in ms */
  durationMs: number;
  zone: string;
  /** Skipped occurrence dates (YYYY-MM-DD, local) */
  exdates?: string[] | null;
  from: Date;
  to: Date;
  limit?: number;
}

/**
 * Expands an RFC 5545 RRULE between two instants, in the user's timezone.
 * Returns [] for an invalid rule rather than throwing, so one bad row cannot
 * break a whole schedule query.
 */
export function expandRecurrence(args: ExpandArgs): Occurrence[] {
  const { rule, dtstart, durationMs, zone, from, to } = args;
  const limit = args.limit ?? 500;

  let parsed: RRuleInstance;
  try {
    const body = rule.trim().toUpperCase().startsWith('RRULE:') ? rule.trim() : `RRULE:${rule.trim()}`;
    parsed = rrulestr(body, { dtstart: toFloating(dtstart, zone) }) as RRuleInstance;
  } catch {
    return [];
  }

  const floatingFrom = toFloating(from, zone);
  const floatingTo = toFloating(to, zone);
  const exdates = new Set(args.exdates ?? []);

  const out: Occurrence[] = [];
  for (const occ of parsed.between(floatingFrom, floatingTo, true)) {
    const local = fromFloating(occ, zone);
    if (!local.isValid) continue;
    const localDate = local.toISODate();
    if (!localDate || exdates.has(localDate)) continue;
    const start = local.toUTC().toJSDate();
    out.push({ start, end: new Date(start.getTime() + durationMs), localDate });
    if (out.length >= limit) break;
  }
  return out;
}

/** Validates an RRULE string without expanding it. */
export function isValidRecurrence(rule: string): boolean {
  try {
    const body = rule.trim().toUpperCase().startsWith('RRULE:') ? rule.trim() : `RRULE:${rule.trim()}`;
    rrulestr(body);
    return true;
  } catch {
    return false;
  }
}

/** Next occurrence strictly after `after`, used by the briefing and rollover jobs. */
export function nextOccurrence(args: Omit<ExpandArgs, 'from' | 'to'> & { after: Date }): Date | null {
  const horizon = new Date(args.after.getTime() + 366 * 24 * 60 * 60 * 1000);
  const found = expandRecurrence({ ...args, from: args.after, to: horizon, limit: 1 });
  return found[0]?.start ?? null;
}
