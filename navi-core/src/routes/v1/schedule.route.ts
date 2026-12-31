import { randomUUID } from 'node:crypto';
import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { ScheduleRepository } from '../../db/repositories/schedule.repository.js';
import {
  computeNextRunAt,
  isValidTimezone,
  validateScheduleRule,
  type ScheduleKind,
} from '../../schedules/schedule-calculator.js';
import {
  ScheduleConflictError,
  ScheduleNotFoundError,
  type SchedulerService,
} from '../../schedules/scheduler-service.js';

const ScheduleKindSchema = z.enum(['once', 'daily', 'weekdays', 'weekly', 'monthly']);

const ScheduleRuleSchema = z
  .object({
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
  })
  .openapi('ScheduleRule');

const ScheduledTaskSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    prompt: z.string(),
    scheduleKind: ScheduleKindSchema,
    ruleJson: ScheduleRuleSchema.nullable(),
    timezone: z.string(),
    targetSessionId: z.string().nullable(),
    notifyOnFinish: z.boolean(),
    enabled: z.boolean(),
    nextRunAt: z.date().nullable(),
    lastRunAt: z.date().nullable(),
    lastRunStatus: z.enum(['success', 'error', 'skipped']).nullable(),
    lastRunSessionId: z.string().nullable(),
    lastRunError: z.string().nullable(),
    runCount: z.number().int(),
    createdBy: z.enum(['user', 'agent']),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .openapi('ScheduledTask');

const ScheduleParamsSchema = z
  .object({
    id: z.string(),
  })
  .openapi('ScheduleParams');

const CreateScheduleBodySchema = z
  .object({
    title: z.string().min(1),
    prompt: z.string().min(1),
    scheduleKind: ScheduleKindSchema,
    rule: ScheduleRuleSchema.nullable().optional(),
    timezone: z.string().optional(),
    onceAt: z.string().optional(),
    targetSessionId: z.string().nullable().optional(),
    notifyOnFinish: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .openapi('CreateScheduleBody');

const UpdateScheduleBodySchema = z
  .object({
    title: z.string().min(1).optional(),
    prompt: z.string().min(1).optional(),
    scheduleKind: ScheduleKindSchema.optional(),
    rule: ScheduleRuleSchema.nullable().optional(),
    timezone: z.string().optional(),
    onceAt: z.string().nullable().optional(),
    targetSessionId: z.string().nullable().optional(),
    notifyOnFinish: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .openapi('UpdateScheduleBody');

const ErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi('ScheduleError');

const errorContent = {
  'application/json': {
    schema: ErrorSchema,
  },
};

function parseOnceAt(value: string | null | undefined, now: Date): Date | string {
  if (!value) {
    return 'onceAt is required for once schedules';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Invalid onceAt datetime';
  }
  if (parsed.getTime() <= now.getTime()) {
    return 'onceAt must be in the future';
  }
  return parsed;
}

export function createScheduleRoute(
  scheduleRepository: ScheduleRepository,
  schedulerService?: SchedulerService,
) {
  const app = new OpenAPIHono();

  const listRoute = createRoute({
    method: 'get',
    path: '/schedules',
    responses: {
      200: {
        description: 'List of scheduled tasks',
        content: {
          'application/json': {
            schema: z.array(ScheduledTaskSchema).openapi('ScheduledTasksList'),
          },
        },
      },
    },
  });

  app.openapi(listRoute, async (c) => {
    const tasks = await scheduleRepository.list();
    return c.json(tasks, 200);
  });

  const createTaskRoute = createRoute({
    method: 'post',
    path: '/schedules',
    request: {
      body: {
        content: {
          'application/json': {
            schema: CreateScheduleBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Scheduled task created',
        content: {
          'application/json': {
            schema: ScheduledTaskSchema,
          },
        },
      },
      400: {
        description: 'Invalid schedule configuration',
        content: errorContent,
      },
    },
  });

  app.openapi(createTaskRoute, async (c) => {
    const body = c.req.valid('json');
    const timezone = body.timezone ?? 'UTC';

    if (!isValidTimezone(timezone)) {
      return c.json({ error: `Invalid timezone: ${timezone}` }, 400);
    }

    const rule = body.rule ?? null;
    const ruleError = validateScheduleRule(body.scheduleKind, rule);
    if (ruleError) {
      return c.json({ error: ruleError }, 400);
    }

    const now = new Date();
    let nextRunAt: Date | null;
    if (body.scheduleKind === 'once') {
      const onceAt = parseOnceAt(body.onceAt, now);
      if (typeof onceAt === 'string') {
        return c.json({ error: onceAt }, 400);
      }
      nextRunAt = computeNextRunAt('once', null, timezone, now, onceAt);
      if (!nextRunAt) {
        return c.json({ error: 'onceAt must be in the future' }, 400);
      }
    } else {
      try {
        nextRunAt = computeNextRunAt(body.scheduleKind, rule, timezone, now);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    const created = await scheduleRepository.create({
      id: randomUUID(),
      title: body.title,
      prompt: body.prompt,
      scheduleKind: body.scheduleKind,
      ruleJson: rule,
      timezone,
      targetSessionId: body.targetSessionId ?? null,
      notifyOnFinish: body.notifyOnFinish ?? false,
      enabled: body.enabled ?? true,
      nextRunAt,
      createdBy: 'user',
    });

    return c.json(created, 201);
  });

  const updateTaskRoute = createRoute({
    method: 'patch',
    path: '/schedules/:id',
    request: {
      params: ScheduleParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: UpdateScheduleBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Scheduled task updated',
        content: {
          'application/json': {
            schema: ScheduledTaskSchema,
          },
        },
      },
      400: { description: 'Invalid schedule configuration', content: errorContent },
      404: { description: 'Scheduled task not found', content: errorContent },
    },
  });

  app.openapi(updateTaskRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = await scheduleRepository.getById(id);
    if (!existing) {
      return c.json({ error: 'Schedule not found' }, 404);
    }

    const timezone = body.timezone ?? existing.timezone;
    if (!isValidTimezone(timezone)) {
      return c.json({ error: `Invalid timezone: ${timezone}` }, 400);
    }

    const kind: ScheduleKind = body.scheduleKind ?? existing.scheduleKind;
    const rule = body.rule !== undefined ? body.rule : existing.ruleJson;
    const ruleError = validateScheduleRule(kind, rule);
    if (ruleError) {
      return c.json({ error: ruleError }, 400);
    }

    const now = new Date();
    const shouldRecalculate =
      body.scheduleKind !== undefined ||
      body.rule !== undefined ||
      body.timezone !== undefined ||
      body.onceAt !== undefined ||
      body.enabled === true;

    let nextRunAt = existing.nextRunAt;
    if (shouldRecalculate) {
      if (kind === 'once') {
        if (body.onceAt !== undefined) {
          const onceAt = parseOnceAt(body.onceAt, now);
          if (typeof onceAt === 'string') {
            return c.json({ error: onceAt }, 400);
          }
          nextRunAt = onceAt;
        } else if (!existing.nextRunAt || existing.nextRunAt.getTime() <= now.getTime()) {
          return c.json({ error: 'onceAt must be in the future' }, 400);
        }
      } else {
        try {
          nextRunAt = computeNextRunAt(kind, rule, timezone, now);
        } catch (err) {
          return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
        }
      }
    }

    const updated = await scheduleRepository.update(id, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.prompt !== undefined ? { prompt: body.prompt } : {}),
      ...(body.scheduleKind !== undefined ? { scheduleKind: body.scheduleKind } : {}),
      ...(body.rule !== undefined ? { ruleJson: rule } : {}),
      ...(body.timezone !== undefined ? { timezone } : {}),
      ...(body.targetSessionId !== undefined ? { targetSessionId: body.targetSessionId } : {}),
      ...(body.notifyOnFinish !== undefined ? { notifyOnFinish: body.notifyOnFinish } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(shouldRecalculate ? { nextRunAt } : {}),
    });

    if (!updated) {
      return c.json({ error: 'Schedule not found' }, 404);
    }

    return c.json(updated, 200);
  });

  const deleteTaskRoute = createRoute({
    method: 'delete',
    path: '/schedules/:id',
    request: { params: ScheduleParamsSchema },
    responses: {
      204: { description: 'Scheduled task deleted' },
      404: { description: 'Scheduled task not found', content: errorContent },
    },
  });

  app.openapi(deleteTaskRoute, async (c) => {
    const { id } = c.req.valid('param');
    const deleted = await scheduleRepository.delete(id);
    if (!deleted) {
      return c.json({ error: 'Schedule not found' }, 404);
    }
    return new Response(null, { status: 204 });
  });

  const runNowRoute = createRoute({
    method: 'post',
    path: '/schedules/:id/run-now',
    request: { params: ScheduleParamsSchema },
    responses: {
      200: {
        description: 'Scheduled task executed',
        content: {
          'application/json': {
            schema: ScheduledTaskSchema,
          },
        },
      },
      404: { description: 'Scheduled task not found', content: errorContent },
      409: { description: 'Scheduled task already running', content: errorContent },
      503: { description: 'Scheduler service unavailable', content: errorContent },
    },
  });

  app.openapi(runNowRoute, async (c) => {
    const { id } = c.req.valid('param');
    if (!schedulerService) {
      return c.json({ error: 'Scheduler service unavailable' }, 503);
    }

    try {
      const updated = await schedulerService.runNow(id);
      return c.json(updated, 200);
    } catch (err) {
      if (err instanceof ScheduleNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      if (err instanceof ScheduleConflictError) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
    }
  });

  return app;
}
