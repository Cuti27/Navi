import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ScheduledTask } from '../../db/schema.js';
import type { ScheduleRepository } from '../../db/repositories/schedule.repository.js';
import { createScheduleTools, SCHEDULE_READ_ONLY_TOOLS } from '../schedule-tools.js';

function buildTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'task-1',
    title: 'Daily task',
    prompt: 'Do the thing',
    scheduleKind: 'daily',
    ruleJson: { hour: 9, minute: 0 },
    timezone: 'UTC',
    targetSessionId: null,
    notifyOnFinish: false,
    enabled: true,
    nextRunAt: new Date('2026-01-02T09:00:00.000Z'),
    lastRunAt: null,
    lastRunStatus: null,
    lastRunSessionId: null,
    lastRunError: null,
    runCount: 0,
    createdBy: 'user',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockRepository() {
  return {
    create: vi.fn(),
    getById: vi.fn(),
    list: vi.fn(),
    listDue: vi.fn(),
    update: vi.fn(),
    recordRunResult: vi.fn(),
    delete: vi.fn(),
  };
}

function asRepository(mock: ReturnType<typeof createMockRepository>): ScheduleRepository {
  return mock as unknown as ScheduleRepository;
}

async function executeTool(tool: unknown, input: unknown): Promise<unknown> {
  const execute = (tool as { execute: (args: unknown) => unknown }).execute;
  return execute(input);
}

describe('createScheduleTools', () => {
  let repo: ReturnType<typeof createMockRepository>;
  let tools: ReturnType<typeof createScheduleTools>;

  beforeEach(() => {
    repo = createMockRepository();
    tools = createScheduleTools(asRepository(repo));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('exposes the four schedule tools', () => {
    expect(Object.keys(tools)).toEqual(
      expect.arrayContaining([
        'schedule_list',
        'schedule_create',
        'schedule_toggle',
        'schedule_delete',
      ]),
    );
    expect(Object.keys(tools)).toHaveLength(4);
  });

  it('marks only schedule_list as read-only', () => {
    expect(SCHEDULE_READ_ONLY_TOOLS.has('schedule_list')).toBe(true);
    expect(SCHEDULE_READ_ONLY_TOOLS.has('schedule_create')).toBe(false);
    expect(SCHEDULE_READ_ONLY_TOOLS.has('schedule_toggle')).toBe(false);
    expect(SCHEDULE_READ_ONLY_TOOLS.has('schedule_delete')).toBe(false);
  });

  it('schedule_list returns scheduled tasks with key fields', async () => {
    const task = buildTask();
    repo.list.mockResolvedValue([task]);

    const result = (await executeTool(tools.schedule_list, {})) as {
      count: number;
      schedules: Array<Record<string, unknown>>;
    };

    expect(result.count).toBe(1);
    expect(result.schedules[0]).toMatchObject({
      id: task.id,
      title: task.title,
      scheduleKind: 'daily',
      ruleJson: { hour: 9, minute: 0 },
      timezone: 'UTC',
      enabled: true,
      runCount: 0,
    });
    expect(result.schedules[0].nextRunAt).toBe('2026-01-02T09:00:00.000Z');
  });

  it('schedule_create validates timezone and rule', async () => {
    const badTimezone = await executeTool(tools.schedule_create, {
      title: 'Bad',
      prompt: 'Prompt',
      scheduleKind: 'daily',
      rule: { hour: 9, minute: 0 },
      timezone: 'Not/AZone',
    });
    expect(badTimezone).toHaveProperty('error');
    expect(repo.create).not.toHaveBeenCalled();

    const badRule = await executeTool(tools.schedule_create, {
      title: 'Bad',
      prompt: 'Prompt',
      scheduleKind: 'weekly',
      rule: { hour: 9, minute: 0 },
      timezone: 'UTC',
    });
    expect(badRule).toHaveProperty('error');
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('schedule_create rejects past or missing onceAt for once schedules', async () => {
    const past = await executeTool(tools.schedule_create, {
      title: 'Once',
      prompt: 'Prompt',
      scheduleKind: 'once',
      timezone: 'UTC',
      onceAt: '2020-01-01T00:00:00.000Z',
    });
    expect(past).toHaveProperty('error');

    const missing = await executeTool(tools.schedule_create, {
      title: 'Once',
      prompt: 'Prompt',
      scheduleKind: 'once',
      timezone: 'UTC',
    });
    expect(missing).toHaveProperty('error');
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('schedule_create creates an agent task with computed nextRunAt', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T08:00:00.000Z'));
    repo.create.mockImplementation(async (input: { [key: string]: unknown }) =>
      buildTask({ ...(input as Partial<ScheduledTask>) }),
    );

    const result = (await executeTool(tools.schedule_create, {
      title: 'Daily',
      prompt: 'Prompt',
      scheduleKind: 'daily',
      rule: { hour: 9, minute: 0 },
      timezone: 'UTC',
    })) as Record<string, unknown>;

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Daily',
        prompt: 'Prompt',
        scheduleKind: 'daily',
        ruleJson: { hour: 9, minute: 0 },
        timezone: 'UTC',
        createdBy: 'agent',
        nextRunAt: new Date('2026-01-01T09:00:00.000Z'),
      }),
    );
    expect(result.scheduleKind).toBe('daily');
  });

  it('schedule_toggle recalculates nextRunAt when enabling recurring tasks', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T08:00:00.000Z'));
    const task = buildTask({ enabled: false, nextRunAt: null });
    repo.getById.mockResolvedValue(task);
    repo.update.mockImplementation(async (_id: string, data: Partial<ScheduledTask>) => ({
      ...task,
      ...data,
    }));

    const result = (await executeTool(tools.schedule_toggle, { id: task.id, enabled: true })) as {
      enabled: boolean;
      nextRunAt: string;
    };

    expect(repo.update).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({
        enabled: true,
        nextRunAt: new Date('2026-01-01T09:00:00.000Z'),
      }),
    );
    expect(result.enabled).toBe(true);
    expect(result.nextRunAt).toBe('2026-01-01T09:00:00.000Z');
  });

  it('schedule_toggle disables a task and returns error when missing', async () => {
    const task = buildTask();
    repo.getById.mockResolvedValueOnce(task);
    repo.update.mockResolvedValueOnce({ ...task, enabled: false });

    const disabled = (await executeTool(tools.schedule_toggle, {
      id: task.id,
      enabled: false,
    })) as { enabled: boolean };
    expect(disabled.enabled).toBe(false);

    repo.getById.mockResolvedValueOnce(undefined);
    const missing = await executeTool(tools.schedule_toggle, { id: 'missing', enabled: true });
    expect(missing).toHaveProperty('error');
  });

  it('schedule_delete deletes existing tasks and reports missing ones', async () => {
    repo.delete.mockResolvedValueOnce(true);
    const deleted = (await executeTool(tools.schedule_delete, { id: 'task-1' })) as {
      deleted: boolean;
    };
    expect(deleted.deleted).toBe(true);

    repo.delete.mockResolvedValueOnce(false);
    const missing = await executeTool(tools.schedule_delete, { id: 'missing' });
    expect(missing).toHaveProperty('error');
  });
});
