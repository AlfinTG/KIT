import { describe, expect, it } from 'vitest';
import { detectConflicts, subtractBusy, type BusyBlock } from '../src/planning/conflicts.js';
import { slotsFromGaps } from '../src/planning/free-slots.js';

const block = (title: string, startIso: string, endIso: string): BusyBlock => ({
  itemId: title.toLowerCase().replace(/\s+/g, '-'),
  title,
  type: 'event',
  start: new Date(startIso),
  end: new Date(endIso),
  recurring: false,
});

describe('detectConflicts', () => {
  it('finds a direct overlap', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:00:00Z'), end: new Date('2026-12-10T16:00:00Z') },
      [block('Dentist', '2026-12-10T14:30:00Z', '2026-12-10T15:30:00Z')],
      0,
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.title).toBe('Dentist');
    expect(conflicts[0]!.overlapMinutes).toBe(30);
  });

  it('allows touching endpoints when there is no buffer', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:00:00Z'), end: new Date('2026-12-10T16:00:00Z') },
      [block('Standup', '2026-12-10T14:00:00Z', '2026-12-10T15:00:00Z')],
      0,
    );
    expect(conflicts).toEqual([]);
  });

  it('treats a 5-minute gap as a conflict when the buffer is 10 minutes', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:05:00Z'), end: new Date('2026-12-10T16:00:00Z') },
      [block('Standup', '2026-12-10T14:00:00Z', '2026-12-10T15:00:00Z')],
      10,
    );
    expect(conflicts).toHaveLength(1);
  });

  it('allows a 15-minute gap with a 10-minute buffer', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:15:00Z'), end: new Date('2026-12-10T16:00:00Z') },
      [block('Standup', '2026-12-10T14:00:00Z', '2026-12-10T15:00:00Z')],
      10,
    );
    expect(conflicts).toEqual([]);
  });

  it('reports every overlapping block', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:00:00Z'), end: new Date('2026-12-10T17:00:00Z') },
      [block('A', '2026-12-10T15:00:00Z', '2026-12-10T16:00:00Z'), block('B', '2026-12-10T16:30:00Z', '2026-12-10T17:30:00Z')],
      0,
    );
    expect(conflicts.map((c) => c.title)).toEqual(['A', 'B']);
  });

  it('ignores an event that fully contains the proposal', () => {
    const conflicts = detectConflicts(
      { start: new Date('2026-12-10T15:00:00Z'), end: new Date('2026-12-10T15:30:00Z') },
      [block('Offsite', '2026-12-10T09:00:00Z', '2026-12-10T18:00:00Z')],
      0,
    );
    expect(conflicts).toHaveLength(1);
  });

  it('finds nothing in an empty day', () => {
    expect(detectConflicts({ start: new Date('2026-12-10T15:00:00Z'), end: new Date('2026-12-10T16:00:00Z') }, [], 10)).toEqual([]);
  });
});

describe('subtractBusy', () => {
  const day = { start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T18:00:00Z') };

  it('returns the whole window when nothing is booked', () => {
    const gaps = subtractBusy(day, [], 0);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.start.toISOString()).toBe('2026-12-10T09:00:00.000Z');
    expect(gaps[0]!.end.toISOString()).toBe('2026-12-10T18:00:00.000Z');
  });

  it('splits the window around a meeting', () => {
    const gaps = subtractBusy(day, [block('Call', '2026-12-10T11:00:00Z', '2026-12-10T12:00:00Z')], 0);
    expect(gaps.map((g) => [g.start.toISOString(), g.end.toISOString()])).toEqual([
      ['2026-12-10T09:00:00.000Z', '2026-12-10T11:00:00.000Z'],
      ['2026-12-10T12:00:00.000Z', '2026-12-10T18:00:00.000Z'],
    ]);
  });

  it('expands busy blocks by the buffer', () => {
    const gaps = subtractBusy(day, [block('Call', '2026-12-10T11:00:00Z', '2026-12-10T12:00:00Z')], 15);
    expect(gaps[0]!.end.toISOString()).toBe('2026-12-10T10:45:00.000Z');
    expect(gaps[1]!.start.toISOString()).toBe('2026-12-10T12:15:00.000Z');
  });

  it('merges overlapping and adjacent busy blocks', () => {
    const gaps = subtractBusy(
      day,
      [block('A', '2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z'), block('B', '2026-12-10T10:30:00Z', '2026-12-10T12:00:00Z')],
      0,
    );
    expect(gaps).toHaveLength(2);
    expect(gaps[0]!.end.toISOString()).toBe('2026-12-10T10:00:00.000Z');
    expect(gaps[1]!.start.toISOString()).toBe('2026-12-10T12:00:00.000Z');
  });

  it('returns nothing when the day is full', () => {
    expect(subtractBusy(day, [block('All day', '2026-12-10T08:00:00Z', '2026-12-10T19:00:00Z')], 0)).toEqual([]);
  });

  it('ignores blocks entirely before the window', () => {
    const gaps = subtractBusy(day, [block('Early', '2026-12-10T06:00:00Z', '2026-12-10T07:00:00Z')], 0);
    expect(gaps).toHaveLength(1);
  });
});

describe('slotsFromGaps', () => {
  const baseQuery = {
    from: new Date('2026-12-10T08:00:00Z'),
    to: new Date('2026-12-10T20:00:00Z'),
    durationMinutes: 60,
    zone: 'Europe/London',
    dayWindowStart: '09:00',
    dayWindowEnd: '18:00',
    bufferMin: 0,
  };

  it('clips a gap to working hours', () => {
    const slots = slotsFromGaps(
      [{ start: new Date('2026-12-10T07:00:00Z'), end: new Date('2026-12-10T20:00:00Z') }],
      baseQuery,
    );
    expect(slots[0]!.start).toBe('2026-12-10T09:00:00.000Z');
    expect(slots[0]!.end).toBe('2026-12-10T10:00:00.000Z');
  });

  it('produces one candidate per free day', () => {
    const slots = slotsFromGaps(
      [
        { start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T12:00:00Z') },
        { start: new Date('2026-12-11T09:00:00Z'), end: new Date('2026-12-11T12:00:00Z') },
      ],
      baseQuery,
    );
    expect(slots).toHaveLength(2);
  });

  it('skips gaps shorter than the requested duration', () => {
    const slots = slotsFromGaps(
      [{ start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T09:30:00Z') }],
      baseQuery,
    );
    expect(slots).toEqual([]);
  });

  it('never starts a slot before "now"', () => {
    const slots = slotsFromGaps(
      [{ start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T18:00:00Z') }],
      { ...baseQuery, notBefore: new Date('2026-12-10T13:15:00Z') },
    );
    expect(slots[0]!.start).toBe('2026-12-10T13:15:00.000Z');
  });

  it('reports slack remaining after the slot', () => {
    const slots = slotsFromGaps(
      [{ start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T12:00:00Z') }],
      baseQuery,
    );
    expect(slots[0]!.slackMinutes).toBe(120);
  });

  it('honours a preferred afternoon window', () => {
    const slots = slotsFromGaps(
      [{ start: new Date('2026-12-10T09:00:00Z'), end: new Date('2026-12-10T18:00:00Z') }],
      { ...baseQuery, preferredStart: '13:00', preferredEnd: '17:00' },
    );
    expect(slots[0]!.start).toBe('2026-12-10T13:00:00.000Z');
  });
});
