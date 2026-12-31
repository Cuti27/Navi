import { randomUUID } from 'node:crypto';
import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { ScheduledTask, ScheduleRule } from '../db/schema.js';
import type { ScheduleRepository } from '../db/repositories/schedule.repository.js';
import {
  computeNextRunAt,
  isValidTimezone,
  validateScheduleRule,
  type ScheduleKind,
} from './schedule-calculator.js';

export const SCHEDULE_READ_ONLY_TOOLS: Set<string> = new Set(['schedule_list']);

function serializeTask(task: ScheduledTask) {
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    scheduleKind: task.scheduleKind,
    ruleJson: task.ruleJson ?? null,
    timezone: task.timezone,
    targetSessionId: task.targetSessionId ?? null,
    notifyOnFinish: task.notifyOnFinish,
    enabled: task.enabled,
    nextRunAt: task.nextRunAt ? task.nextRunAt.toISOString() : null,
    lastRunAt: task.lastRunAt ? task.lastRunAt.toISOString() : null,
    lastRunStatus: task.lastRunStatus ?? null,
    runCount: task.runCount,
    createdBy: task.createdBy,
  };
}

export function createScheduleTools(scheduleRepository: ScheduleRepository): Record<string, Tool> {
  return {
    schedule_list: tool({
      description:
        'List all scheduled tasks with their schedule kind, rule, timezone, enabled state, next run and last run status.',
      inputSchema: z.object({}),
      execute: async () => {
        const tasks = await scheduleRepository.list();
        return {
          count: tasks.length,
          schedules: tasks.map(serializeTask),
        };
      },
    }),

    schedule_create: tool({
      description:
        'Create a scheduled task that runs a prompt on a calendar schedule (once, daily, weekdays, weekly or monthly) in an IANA timezone.',
      inputSchema: z.object({
        title: z.string().min(1).describe('Short human-readable title for the schedule.'),
        prompt: z.string().min(1).describe('Prompt to execute when the schedule fires.'),
        scheduleKind: z.enum(['once', 'daily', 'weekdays', 'weekly', 'monthly']),
        rule: z
          .object({
            hour: z.number().int().min(0).max(23),
            minute: z.number().int().min(0).max(59),
            dayOfWeek: z.number().int().min(0).max(6).optional(),
            dayOfMonth: z.number().int().min(1).max(31).optional(),
          })
          .optional(),
        timezone: z.string().default('UTC').describe('IANA timezone, e.g. Europe/Madrid.'),
        onceAt: z.string().optional().describe('ISO datetime for once schedules.'),
        targetSessionId: z.string().optional(),
        notifyOnFinish: z.boolean().optional(),
        enabled: z.boolean().optional(),
      }),
      execute: async (input: {
        title: string;
        prompt: string;
        scheduleKind: ScheduleKind;
        rule?: ScheduleRule;
        timezone?: string;
        onceAt?: string;
        targetSessionId?: string;
        notifyOnFinish?: boolean;
        enabled?: boolean;
      }) => {
        const timezone = input.timezone ?? 'UTC';
        if (!isValidTimezone(timezone)) {
          return { error: `Invalid timezone: ${timezone}` };
        }

        const rule = input.rule ?? null;
        const ruleError = validateScheduleRule(input.scheduleKind, rule);
        if (ruleError) {
          return { error: ruleError };
        }

        const now = new Date();
        let explicitOnceAt: Date | null = null;
        if (input.scheduleKind === 'once') {
          if (!input.onceAt) {
            return { error: 'once schedules require a future onceAt datetime' };
          }
          explicitOnceAt = new Date(input.onceAt);
          if (Number.isNaN(explicitOnceAt.getTime())) {
            return { error: 'Invalid onceAt datetime' };
          }
          if (explicitOnceAt.getTime() <= now.getTime()) {
            return { error: 'onceAt must be in the future' };
          }
        }

        let nextRunAt: Date | null;
        try {
          nextRunAt = computeNextRunAt(input.scheduleKind, rule, timezone, now, explicitOnceAt);
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }

        const created = await scheduleRepository.create({
          id: randomUUID(),
          title: input.title,
          prompt: input.prompt,
          scheduleKind: input.scheduleKind,
          ruleJson: rule,
          timezone,
          targetSessionId: input.targetSessionId ?? null,
          notifyOnFinish: input.notifyOnFinish ?? false,
          enabled: input.enabled ?? true,
          nextRunAt,
          createdBy: 'agent',
        });

        return serializeTask(created);
      },
    }),

    schedule_toggle: tool({
      description: 'Enable or disable an existing scheduled task by id.',
      inputSchema: z.object({
        id: z.string().min(1),
        enabled: z.boolean(),
      }),
      execute: async ({ id, enabled }: { id: string; enabled: boolean }) => {
        const existing = await scheduleRepository.getById(id);
        if (!existing) {
          return { error: `Schedule not found: ${id}` };
        }

        let nextRunAt = existing.nextRunAt;
        if (enabled && existing.scheduleKind !== 'once') {
          try {
            nextRunAt = computeNextRunAt(
              existing.scheduleKind,
              existing.ruleJson,
              existing.timezone,
              new Date(),
            );
          } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
          }
        }

        const updated = await scheduleRepository.update(id, { enabled, nextRunAt });
        if (!updated) {
          return { error: `Schedule not found: ${id}` };
        }
        return serializeTask(updated);
      },
    }),

    schedule_delete: tool({
      description: 'Delete a scheduled task by id. Requires explicit user approval.',
      inputSchema: z.object({
        id: z.string().min(1),
      }),
      execute: async ({ id }: { id: string }) => {
        const deleted = await scheduleRepository.delete(id);
        if (!deleted) {
          return { error: `Schedule not found: ${id}` };
        }
        return { id, deleted: true };
      },
    }),
  };
}
