import type { ScheduledTask, ScheduleRule } from '../db/schema.js';

export type ScheduleKind = ScheduledTask['scheduleKind'];

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function getZonedParts(date: Date, timezone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  const hour = values.hour === 24 ? 0 : values.hour;
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour,
    minute: values.minute,
  };
}

/**
 * Converts a wall-clock time in an IANA timezone to the corresponding UTC
 * instant. Uses a bounded fixed-point iteration over Intl offset data, which
 * stays finite across DST gaps/overlaps (settling on a valid adjacent instant).
 */
function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;

  for (let i = 0; i < 4; i++) {
    const parts = getZonedParts(new Date(guess), timezone);
    const localAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0,
    );
    const diff = targetAsUtc - localAsUtc;
    if (diff === 0) {
      break;
    }
    guess += diff;
  }

  return new Date(guess);
}

function dayOfWeekFor(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isIntegerInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function isValidTimezone(tz: string): boolean {
  if (typeof tz !== 'string' || tz.trim() === '') {
    return false;
  }
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function validateScheduleRule(
  kind: ScheduleKind,
  rule: ScheduleRule | null | undefined,
): string | null {
  if (kind === 'once') {
    return null;
  }

  if (!rule) {
    return `Missing schedule rule for ${kind} schedule`;
  }

  if (!isIntegerInRange(rule.hour, 0, 23)) {
    return 'Invalid hour: expected an integer between 0 and 23';
  }

  if (!isIntegerInRange(rule.minute, 0, 59)) {
    return 'Invalid minute: expected an integer between 0 and 59';
  }

  if (kind === 'weekly' && !isIntegerInRange(rule.dayOfWeek, 0, 6)) {
    return 'Invalid dayOfWeek: expected an integer between 0 (Sunday) and 6 (Saturday)';
  }

  if (kind === 'monthly' && !isIntegerInRange(rule.dayOfMonth, 1, 31)) {
    return 'Invalid dayOfMonth: expected an integer between 1 and 31';
  }

  return null;
}

export function computeNextRunAt(
  kind: ScheduleKind,
  rule: ScheduleRule | null | undefined,
  timezone: string,
  afterDate: Date,
  explicitOnceAt?: Date | null,
): Date | null {
  if (!isValidTimezone(timezone)) {
    throw new Error(`Invalid timezone: ${timezone}`);
  }

  const ruleError = validateScheduleRule(kind, rule);
  if (ruleError) {
    throw new Error(ruleError);
  }

  if (kind === 'once') {
    if (!explicitOnceAt || Number.isNaN(explicitOnceAt.getTime())) {
      return null;
    }
    return explicitOnceAt.getTime() > afterDate.getTime() ? explicitOnceAt : null;
  }

  const safeRule = rule as ScheduleRule;
  const afterParts = getZonedParts(afterDate, timezone);

  if (kind === 'monthly') {
    for (let monthOffset = 0; monthOffset <= 24; monthOffset++) {
      const monthDate = new Date(Date.UTC(afterParts.year, afterParts.month - 1 + monthOffset, 1));
      const year = monthDate.getUTCFullYear();
      const month = monthDate.getUTCMonth() + 1;
      const day = Math.min(safeRule.dayOfMonth as number, daysInMonth(year, month));
      const candidate = zonedTimeToUtc(year, month, day, safeRule.hour, safeRule.minute, timezone);
      if (candidate.getTime() > afterDate.getTime()) {
        return candidate;
      }
    }
    return null;
  }

  for (let dayOffset = 0; dayOffset <= 370; dayOffset++) {
    const date = new Date(
      Date.UTC(afterParts.year, afterParts.month - 1, afterParts.day + dayOffset),
    );
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const dow = dayOfWeekFor(year, month, day);

    let matches = true;
    if (kind === 'weekdays') {
      matches = dow >= 1 && dow <= 5;
    } else if (kind === 'weekly') {
      matches = dow === safeRule.dayOfWeek;
    }

    if (!matches) {
      continue;
    }

    const candidate = zonedTimeToUtc(year, month, day, safeRule.hour, safeRule.minute, timezone);
    if (candidate.getTime() > afterDate.getTime()) {
      return candidate;
    }
  }

  return null;
}
