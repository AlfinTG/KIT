import { describe, expect, it } from 'vitest';
import { parseInstant, assertInterval } from '../src/tools/validators/date.js';

/**
 * These are the values a model is expected to produce for natural speech. The
 * backend's job is to normalise them to the right UTC instant and to reject the
 * ones that would silently land on the wrong day or hour.
 *
 * Every expected value is the UTC instant a careful human would mean.
 */

interface Case {
  label: string;
  input: string;
  zone: string;
  expect: string;
}

const VALID: Case[] = [
  // --- bare dates: anchored to 09:00 local, winter (GMT, +00) ---
  { label: '"tomorrow" in winter', input: '2026-12-10', zone: 'Europe/London', expect: '2026-12-10T09:00:00.000Z' },
  { label: '"on the 5th" (Jan, London)', input: '2026-01-05', zone: 'Europe/London', expect: '2026-01-05T09:00:00.000Z' },
  { label: '"end of the month" in February', input: '2026-02-28', zone: 'Europe/London', expect: '2026-02-28T09:00:00.000Z' },
  { label: 'leap day 2028', input: '2028-02-29', zone: 'Europe/London', expect: '2028-02-29T09:00:00.000Z' },
  { label: 'far future exam date', input: '2027-03-14', zone: 'Europe/London', expect: '2027-03-14T09:00:00.000Z' },
  { label: 'last day of a 31-day month', input: '2026-01-31', zone: 'Europe/London', expect: '2026-01-31T09:00:00.000Z' },
  { label: 'December 31st', input: '2026-12-31', zone: 'Europe/London', expect: '2026-12-31T09:00:00.000Z' },

  // --- bare dates in summer (BST, +01) must shift by an hour ---
  { label: 'bare date in July (BST)', input: '2026-07-15', zone: 'Europe/London', expect: '2026-07-15T08:00:00.000Z' },
  { label: 'bare date in August (BST)', input: '2026-08-01', zone: 'Europe/London', expect: '2026-08-01T08:00:00.000Z' },
  { label: 'day before DST ends', input: '2026-10-24', zone: 'Europe/London', expect: '2026-10-24T08:00:00.000Z' },
  { label: 'day after DST ends', input: '2026-10-26', zone: 'Europe/London', expect: '2026-10-26T09:00:00.000Z' },
  { label: 'bare date in New York winter', input: '2026-01-15', zone: 'America/New_York', expect: '2026-01-15T14:00:00.000Z' },

  // --- explicit offsets, exact instants ---
  { label: '3pm GMT', input: '2026-12-10T15:00:00+00:00', zone: 'Europe/London', expect: '2026-12-10T15:00:00.000Z' },
  { label: '3pm BST', input: '2026-07-15T15:00:00+01:00', zone: 'Europe/London', expect: '2026-07-15T14:00:00.000Z' },
  { label: '9am New York', input: '2026-06-01T09:00:00-04:00', zone: 'America/New_York', expect: '2026-06-01T13:00:00.000Z' },
  { label: 'midnight UTC', input: '2026-05-05T00:00:00Z', zone: 'Europe/London', expect: '2026-05-05T00:00:00.000Z' },
  { label: 'tonight at 12 (next day midnight)', input: '2026-12-11T00:00:00+00:00', zone: 'Europe/London', expect: '2026-12-11T00:00:00.000Z' },
  { label: 'in 2 hours', input: '2026-12-09T17:45:00+00:00', zone: 'Europe/London', expect: '2026-12-09T17:45:00.000Z' },
  { label: 'half-past boundary', input: '2026-12-10T15:30:00+00:00', zone: 'Europe/London', expect: '2026-12-10T15:30:00.000Z' },
  { label: 'late evening, no date rollover bug', input: '2026-12-10T23:59:00+00:00', zone: 'Europe/London', expect: '2026-12-10T23:59:00.000Z' },
  { label: 'IST offset (+05:30)', input: '2026-03-02T10:00:00+05:30', zone: 'Asia/Kolkata', expect: '2026-03-02T04:30:00.000Z' },
  { label: 'JST offset (+09:00)', input: '2026-03-02T10:00:00+09:00', zone: 'Asia/Tokyo', expect: '2026-03-02T01:00:00.000Z' },
  { label: 'offset without colon', input: '2026-03-02T10:00:00+0900', zone: 'Asia/Tokyo', expect: '2026-03-02T01:00:00.000Z' },
  { label: 'fractional seconds tolerated', input: '2026-12-10T15:00:00.500Z', zone: 'Europe/London', expect: '2026-12-10T15:00:00.500Z' },
  { label: 'out-of-zone offset converted', input: '2026-12-10T15:00:00+05:00', zone: 'Europe/London', expect: '2026-12-10T10:00:00.000Z' },

  // --- DST edges ---
  { label: 'just before spring-forward', input: '2026-03-29T00:30:00+00:00', zone: 'Europe/London', expect: '2026-03-29T00:30:00.000Z' },
  { label: 'just after spring-forward', input: '2026-03-29T02:30:00+01:00', zone: 'Europe/London', expect: '2026-03-29T01:30:00.000Z' },
  { label: 'just before autumn fallback', input: '2026-10-25T00:30:00+01:00', zone: 'Europe/London', expect: '2026-10-24T23:30:00.000Z' },
  { label: 'just after autumn fallback', input: '2026-10-25T02:30:00+00:00', zone: 'Europe/London', expect: '2026-10-25T02:30:00.000Z' },
  { label: 'US spring-forward date', input: '2026-03-08T12:00:00-04:00', zone: 'America/New_York', expect: '2026-03-08T16:00:00.000Z' },

  // --- past dates are legal: users log what happened ---
  { label: 'last Monday (past)', input: '2026-12-01T09:00:00+00:00', zone: 'Europe/London', expect: '2026-12-01T09:00:00.000Z' },
  { label: 'far past', input: '2019-06-01T09:00:00+01:00', zone: 'Europe/London', expect: '2019-06-01T08:00:00.000Z' },
  { label: 'far future', input: '2099-01-01T09:00:00+00:00', zone: 'Europe/London', expect: '2099-01-01T09:00:00.000Z' },
];

interface BadCase {
  label: string;
  input: string;
}

const INVALID: BadCase[] = [
  { label: 'no offset (ambiguous local time)', input: '2026-12-10T15:00:00' },
  { label: 'impossible date 29 Feb 2026', input: '2026-02-29T10:00:00Z' },
  { label: 'month 13', input: '2026-13-01T10:00:00Z' },
  { label: 'day 32', input: '2026-01-32T10:00:00Z' },
  { label: 'year too early', input: '1969-12-31T23:00:00Z' },
  { label: 'year too late', input: '2201-01-01T00:00:00Z' },
  { label: 'empty string', input: '' },
  { label: 'free text', input: 'next friday afternoon' },
  { label: 'time only', input: '15:00' },
  { label: 'garbage', input: 'not-a-date' },
  { label: 'hour 25', input: '2026-12-10T25:00:00Z' },
];

describe('parseInstant — natural-language date normalisation', () => {
  it('covers at least 40 natural-language date cases', () => {
    expect(VALID.length + INVALID.length).toBeGreaterThanOrEqual(40);
  });

  for (const c of VALID) {
    it(`normalises ${c.label}`, () => {
      expect(parseInstant(c.input, 'when', c.zone).toISOString()).toBe(c.expect);
    });
  }

  for (const c of INVALID) {
    it(`rejects ${c.label}`, () => {
      expect(() => parseInstant(c.input, 'when', 'Europe/London')).toThrow();
    });
  }

  it('reports the field name so the model can self-correct', () => {
    expect(() => parseInstant('nope', 'start_datetime', 'UTC')).toThrow(/start_datetime/);
  });
});

describe('assertInterval', () => {
  it('accepts a normal meeting', () => {
    expect(() => assertInterval(new Date('2026-12-10T15:00:00Z'), new Date('2026-12-10T16:00:00Z'))).not.toThrow();
  });

  it('rejects end before start', () => {
    expect(() => assertInterval(new Date('2026-12-10T16:00:00Z'), new Date('2026-12-10T15:00:00Z'))).toThrow(/after start/);
  });

  it('rejects zero-length blocks', () => {
    const t = new Date('2026-12-10T15:00:00Z');
    expect(() => assertInterval(t, t)).toThrow();
  });

  it('rejects blocks longer than a week', () => {
    expect(() => assertInterval(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-20T00:00:00Z'))).toThrow(/7 days/);
  });
});
