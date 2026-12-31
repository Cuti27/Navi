import { describe, it, expect } from 'vitest';
import { computeNextRunAt, isValidTimezone, validateScheduleRule } from '../schedule-calculator.js';

describe('isValidTimezone', () => {
  it('accepts valid IANA timezones', () => {
    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('Europe/Madrid')).toBe(true);
    expect(isValidTimezone('America/New_York')).toBe(true);
  });

  it('rejects empty and invalid timezones', () => {
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone('   ')).toBe(false);
    expect(isValidTimezone('Not/A_Real_Zone')).toBe(false);
  });
});

describe('validateScheduleRule', () => {
  it('accepts once with null or undefined rule', () => {
    expect(validateScheduleRule('once', null)).toBeNull();
    expect(validateScheduleRule('once', undefined)).toBeNull();
  });

  it('validates daily and weekdays rules', () => {
    expect(validateScheduleRule('daily', { hour: 9, minute: 30 })).toBeNull();
    expect(validateScheduleRule('weekdays', { hour: 0, minute: 0 })).toBeNull();
    expect(validateScheduleRule('daily', null)).not.toBeNull();
    expect(validateScheduleRule('daily', { hour: 24, minute: 0 })).not.toBeNull();
    expect(validateScheduleRule('daily', { hour: 9, minute: 60 })).not.toBeNull();
    expect(validateScheduleRule('weekdays', { hour: 1.5, minute: 0 })).not.toBeNull();
  });

  it('requires dayOfWeek for weekly', () => {
    expect(validateScheduleRule('weekly', { hour: 9, minute: 0, dayOfWeek: 1 })).toBeNull();
    expect(validateScheduleRule('weekly', { hour: 9, minute: 0 })).not.toBeNull();
    expect(validateScheduleRule('weekly', { hour: 9, minute: 0, dayOfWeek: 7 })).not.toBeNull();
  });

  it('requires dayOfMonth within range for monthly', () => {
    expect(validateScheduleRule('monthly', { hour: 9, minute: 0, dayOfMonth: 31 })).toBeNull();
    expect(validateScheduleRule('monthly', { hour: 9, minute: 0 })).not.toBeNull();
    expect(validateScheduleRule('monthly', { hour: 9, minute: 0, dayOfMonth: 0 })).not.toBeNull();
    expect(validateScheduleRule('monthly', { hour: 9, minute: 0, dayOfMonth: 32 })).not.toBeNull();
  });
});

describe('computeNextRunAt', () => {
  it('throws for invalid timezone or rule', () => {
    const after = new Date('2026-01-01T00:00:00.000Z');
    expect(() => computeNextRunAt('daily', { hour: 9, minute: 0 }, 'Bad/Zone', after)).toThrow(
      'Invalid timezone',
    );
    expect(() => computeNextRunAt('daily', null, 'UTC', after)).toThrow();
    expect(() => computeNextRunAt('weekly', { hour: 9, minute: 0 }, 'UTC', after)).toThrow();
  });

  it('returns explicit future date for once and null for past or missing dates', () => {
    const after = new Date('2026-01-01T12:00:00.000Z');
    const future = new Date('2026-01-02T12:00:00.000Z');
    expect(computeNextRunAt('once', null, 'UTC', after, future)).toEqual(future);
    expect(
      computeNextRunAt('once', null, 'UTC', after, new Date('2026-01-01T12:00:00.000Z')),
    ).toBeNull();
    expect(
      computeNextRunAt('once', null, 'UTC', after, new Date('2025-12-31T12:00:00.000Z')),
    ).toBeNull();
    expect(computeNextRunAt('once', null, 'UTC', after, null)).toBeNull();
  });

  it('computes the next daily occurrence strictly after the reference date', () => {
    const after = new Date('2026-01-01T10:00:00.000Z');
    const next = computeNextRunAt('daily', { hour: 9, minute: 0 }, 'UTC', after);
    expect(next?.toISOString()).toBe('2026-01-02T09:00:00.000Z');
  });

  it('computes daily occurrence later the same day when time has not passed', () => {
    const after = new Date('2026-01-01T08:00:00.000Z');
    const next = computeNextRunAt('daily', { hour: 9, minute: 0 }, 'UTC', after);
    expect(next?.toISOString()).toBe('2026-01-01T09:00:00.000Z');
  });

  it('skips the weekend for weekdays (Friday -> Monday)', () => {
    // 2026-01-09 is a Friday
    const after = new Date('2026-01-09T10:00:00.000Z');
    const next = computeNextRunAt('weekdays', { hour: 9, minute: 0 }, 'UTC', after);
    expect(next?.toISOString()).toBe('2026-01-12T09:00:00.000Z');
  });

  it('computes the next weekly occurrence for the configured day', () => {
    // 2026-01-09 is a Friday; next Monday is 2026-01-12
    const after = new Date('2026-01-09T10:00:00.000Z');
    const next = computeNextRunAt('weekly', { hour: 9, minute: 0, dayOfWeek: 1 }, 'UTC', after);
    expect(next?.toISOString()).toBe('2026-01-12T09:00:00.000Z');
  });

  it('clamps day 31 to the last day of February (non-leap and leap years)', () => {
    const nonLeap = computeNextRunAt(
      'monthly',
      { hour: 9, minute: 0, dayOfMonth: 31 },
      'UTC',
      new Date('2025-01-31T12:00:00.000Z'),
    );
    expect(nonLeap?.toISOString()).toBe('2025-02-28T09:00:00.000Z');

    const leap = computeNextRunAt(
      'monthly',
      { hour: 9, minute: 0, dayOfMonth: 31 },
      'UTC',
      new Date('2024-01-31T12:00:00.000Z'),
    );
    expect(leap?.toISOString()).toBe('2024-02-29T09:00:00.000Z');
  });

  it('handles Europe/Madrid spring DST transition', () => {
    // DST starts 2026-03-29 02:00 -> 03:00 local. 09:00 local is 07:00 UTC.
    const after = new Date('2026-03-28T10:00:00.000Z');
    const next = computeNextRunAt('daily', { hour: 9, minute: 0 }, 'Europe/Madrid', after);
    expect(next?.toISOString()).toBe('2026-03-29T07:00:00.000Z');

    // 02:30 does not exist on the transition day; must still return a valid future instant.
    const gapAfter = new Date('2026-03-28T12:00:00.000Z');
    const gapNext = computeNextRunAt('daily', { hour: 2, minute: 30 }, 'Europe/Madrid', gapAfter);
    expect(gapNext).toBeInstanceOf(Date);
    expect(gapNext!.getTime()).toBeGreaterThan(gapAfter.getTime());
    expect(gapNext?.toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });

  it('handles Europe/Madrid autumn DST transition', () => {
    // DST ends 2026-10-25 03:00 -> 02:00 local. 09:00 local is 08:00 UTC.
    const after = new Date('2026-10-24T10:00:00.000Z');
    const next = computeNextRunAt('daily', { hour: 9, minute: 0 }, 'Europe/Madrid', after);
    expect(next?.toISOString()).toBe('2026-10-25T08:00:00.000Z');

    // 02:30 is ambiguous on the transition day; resolution must remain deterministic and safe.
    const overlapAfter = new Date('2026-10-24T12:00:00.000Z');
    const overlapNext = computeNextRunAt(
      'daily',
      { hour: 2, minute: 30 },
      'Europe/Madrid',
      overlapAfter,
    );
    expect(overlapNext).toBeInstanceOf(Date);
    expect(overlapNext!.getTime()).toBeGreaterThan(overlapAfter.getTime());
  });
});
