import { describe, expect, it } from 'vitest';
import { expandRecurrence, isValidRecurrence, nextOccurrence } from '../src/planning/recurrence.js';

const ZONE = 'Europe/London';

describe('expandRecurrence', () => {
  it('keeps 18:30 local across the spring DST change', () => {
    // Gym Mondays/Wednesdays/Fridays at 18:30 local, starting in GMT.
    const occ = expandRecurrence({
      rule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR',
      dtstart: new Date('2026-03-23T18:30:00Z'),
      durationMs: 60 * 60_000,
      zone: ZONE,
      from: new Date('2026-03-23T00:00:00Z'),
      to: new Date('2026-04-05T23:59:59Z'),
    });

    expect(occ.length).toBe(6);
    // Before 29 March: 18:30 UTC. After: 17:30 UTC, still 18:30 local.
    expect(occ[0]!.start.toISOString()).toBe('2026-03-23T18:30:00.000Z');
    expect(occ[3]!.start.toISOString()).toBe('2026-03-30T17:30:00.000Z');

    for (const o of occ) {
      const local = new Date(o.start.getTime() + 0);
      void local;
    }
    // Local hour is always 18:30, whatever the offset.
    const localHours = occ.map((o) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(o.start),
    );
    expect(new Set(localHours)).toEqual(new Set(['18:30']));
  });

  it('excludes weekends for a weekday standup', () => {
    const occ = expandRecurrence({
      rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      dtstart: new Date('2026-12-07T10:00:00Z'),
      durationMs: 15 * 60_000,
      zone: ZONE,
      from: new Date('2026-12-07T00:00:00Z'),
      to: new Date('2026-12-13T23:59:59Z'),
    });
    expect(occ.map((o) => o.localDate)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ]);
  });

  it('skips an occurrence listed in exdate', () => {
    const occ = expandRecurrence({
      rule: 'FREQ=WEEKLY;BYDAY=WE',
      dtstart: new Date('2026-12-02T18:30:00Z'),
      durationMs: 60 * 60_000,
      zone: ZONE,
      exdates: ['2026-12-09'],
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2026-12-31T23:59:59Z'),
    });
    expect(occ.map((o) => o.localDate)).not.toContain('2026-12-09');
    expect(occ.map((o) => o.localDate)).toContain('2026-12-16');
  });

  it('preserves duration across every occurrence', () => {
    const occ = expandRecurrence({
      rule: 'FREQ=DAILY;COUNT=5',
      dtstart: new Date('2026-03-27T09:00:00Z'),
      durationMs: 45 * 60_000,
      zone: ZONE,
      from: new Date('2026-03-27T00:00:00Z'),
      to: new Date('2026-04-05T00:00:00Z'),
    });
    for (const o of occ) expect(o.end.getTime() - o.start.getTime()).toBe(45 * 60_000);
  });

  it('handles monthly recurrence on the 31st by skipping short months', () => {
    const occ = expandRecurrence({
      rule: 'FREQ=MONTHLY;BYMONTHDAY=31',
      dtstart: new Date('2026-01-31T09:00:00Z'),
      durationMs: 30 * 60_000,
      zone: ZONE,
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-06-30T00:00:00Z'),
    });
    expect(occ.map((o) => o.localDate)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
  });

  it('returns an empty list for a malformed rule instead of throwing', () => {
    expect(
      expandRecurrence({
        rule: 'FREQ=NONSENSE',
        dtstart: new Date('2026-01-01T09:00:00Z'),
        durationMs: 60_000,
        zone: ZONE,
        from: new Date('2026-01-01T00:00:00Z'),
        to: new Date('2026-02-01T00:00:00Z'),
      }),
    ).toEqual([]);
  });

  it('respects the occurrence limit', () => {
    const occ = expandRecurrence({
      rule: 'FREQ=DAILY',
      dtstart: new Date('2026-01-01T09:00:00Z'),
      durationMs: 60_000,
      zone: ZONE,
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-12-31T00:00:00Z'),
      limit: 3,
    });
    expect(occ).toHaveLength(3);
  });
});

describe('isValidRecurrence', () => {
  it('accepts RFC 5545 rules with and without the prefix', () => {
    expect(isValidRecurrence('FREQ=WEEKLY;BYDAY=MO')).toBe(true);
    expect(isValidRecurrence('RRULE:FREQ=DAILY;INTERVAL=2')).toBe(true);
  });

  it('rejects garbage', () => {
    expect(isValidRecurrence('every tuesday')).toBe(false);
    expect(isValidRecurrence('FREQ=SOMETIMES')).toBe(false);
  });
});

describe('nextOccurrence', () => {
  it('finds the next instance after a given instant', () => {
    const next = nextOccurrence({
      rule: 'FREQ=WEEKLY;BYDAY=MO',
      dtstart: new Date('2026-12-07T10:00:00Z'),
      durationMs: 30 * 60_000,
      zone: ZONE,
      after: new Date('2026-12-08T00:00:00Z'),
    });
    expect(next?.toISOString()).toBe('2026-12-14T10:00:00.000Z');
  });
});
