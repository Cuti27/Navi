import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ScheduledTask } from '../../db/schema.js';
import type { ScheduleRepository } from '../../db/repositories/schedule.repository.js';
import { SchedulerService, ScheduleNotFoundError } from '../scheduler-service.js';

function buildTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: randomUUID(),
    title: 'Daily task',
    prompt: 'Do the thing',
    scheduleKind: 'daily',
    ruleJson: { hour: 9, minute: 0 },
    timezone: 'UTC',
    targetSessionId: null,
    notifyOnFinish: false,
    enabled: true,
    nextRunAt: new Date('2026-01-01T10:00:00.000Z'),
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

function createMockRepository(): {
  create: ReturnType<typeof vi.fn>;
  getById: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
  listDue: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  recordRunResult: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
} {
  return {
    create: vi.fn(),
    getById: vi.fn(),
    list: vi.fn(),
    listDue: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
    recordRunResult: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn(),
  };
}

function asRepository(mock: ReturnType<typeof createMockRepository>): ScheduleRepository {
  return mock as unknown as ScheduleRepository;
}

describe('SchedulerService', () => {
  let repo: ReturnType<typeof createMockRepository>;
  let service: SchedulerService;

  beforeEach(() => {
    repo = createMockRepository();
    service = new SchedulerService({
      scheduleRepository: asRepository(repo),
      onExecuteTask: vi.fn().mockResolvedValue({ sessionId: 'session-1' }),
    });
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
  });

  it('tick disables once tasks and records null nextRunAt', async () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    const task = buildTask({
      scheduleKind: 'once',
      ruleJson: null,
      nextRunAt: new Date('2026-01-01T09:00:00.000Z'),
    });
    repo.listDue.mockResolvedValue([task]);
    const onExecuteTask = vi.fn().mockResolvedValue({ sessionId: 'session-1' });
    service = new SchedulerService({
      scheduleRepository: asRepository(repo),
      onExecuteTask,
    });

    const result = await service.tick(now);

    expect(result).toEqual({ checked: 1, executed: 1, skipped: 0, failed: 0 });
    expect(onExecuteTask).toHaveBeenCalledWith(task);
    expect(repo.recordRunResult).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({
        lastRunAt: now,
        lastRunStatus: 'success',
        lastRunSessionId: 'session-1',
        nextRunAt: null,
        enabled: false,
      }),
    );
  });

  it('tick reprograms recurring tasks even when execution fails', async () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    const task = buildTask();
    repo.listDue.mockResolvedValue([task]);
    const onExecuteTask = vi.fn().mockRejectedValue(new Error('boom'));
    service = new SchedulerService({
      scheduleRepository: asRepository(repo),
      onExecuteTask,
    });

    const result = await service.tick(now);

    expect(result).toEqual({ checked: 1, executed: 0, skipped: 0, failed: 1 });
    expect(repo.recordRunResult).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({
        lastRunAt: now,
        lastRunStatus: 'error',
        lastRunError: 'boom',
        nextRunAt: new Date('2026-01-02T09:00:00.000Z'),
        enabled: true,
      }),
    );
    expect(service.isRunning(task.id)).toBe(false);
  });

  it('tick uses a mutex to avoid double execution of the same task', async () => {
    const now = new Date('2026-01-01T10:00:00.000Z');
    const task = buildTask();
    repo.listDue.mockResolvedValue([task]);

    let release!: () => void;
    const execution = new Promise<void>((resolve) => {
      release = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const onExecuteTask = vi.fn().mockImplementation(async () => {
      markStarted();
      await execution;
      return { sessionId: 'session-1' };
    });
    service = new SchedulerService({
      scheduleRepository: asRepository(repo),
      onExecuteTask,
    });

    const firstTick = service.tick(now);
    await started;

    const secondResult = await service.tick(now);
    expect(secondResult).toEqual({ checked: 1, executed: 0, skipped: 1, failed: 0 });
    expect(onExecuteTask).toHaveBeenCalledTimes(1);
    expect(service.isRunning(task.id)).toBe(true);

    release();
    const firstResult = await firstTick;
    expect(firstResult).toEqual({ checked: 1, executed: 1, skipped: 0, failed: 0 });
    expect(service.isRunning(task.id)).toBe(false);
  });

  it('runNow executes without changing a recurring task nextRunAt', async () => {
    const now = new Date('2026-01-01T10:30:00.000Z');
    const nextRunAt = new Date('2026-01-02T09:00:00.000Z');
    const task = buildTask({ nextRunAt });
    repo.getById.mockResolvedValue(task);
    const updatedTask = { ...task, lastRunAt: now, lastRunStatus: 'success' as const };
    repo.recordRunResult.mockResolvedValue(updatedTask);

    const result = await service.runNow(task.id, now);

    expect(result).toEqual(updatedTask);
    expect(repo.recordRunResult).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({
        lastRunAt: now,
        lastRunStatus: 'success',
        lastRunSessionId: 'session-1',
        nextRunAt,
        enabled: task.enabled,
      }),
    );
  });

  it('runNow throws ScheduleNotFoundError for missing tasks', async () => {
    repo.getById.mockResolvedValue(undefined);
    await expect(service.runNow('missing')).rejects.toBeInstanceOf(ScheduleNotFoundError);
  });

  it('runNow throws ScheduleConflictError when the task is already running', async () => {
    const task = buildTask();
    repo.getById.mockResolvedValue(task);

    let release!: () => void;
    const execution = new Promise<void>((resolve) => {
      release = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const onExecuteTask = vi.fn().mockImplementation(async () => {
      markStarted();
      await execution;
      return { sessionId: 'session-1' };
    });
    service = new SchedulerService({
      scheduleRepository: asRepository(repo),
      onExecuteTask,
    });

    const firstRun = service.runNow(task.id);
    await started;

    await expect(service.runNow(task.id)).rejects.toMatchObject({
      name: 'ScheduleConflictError',
      status: 409,
    });

    release();
    await firstRun;
    expect(service.isRunning(task.id)).toBe(false);
  });

  it('start is idempotent, polls on the interval and stop clears it', async () => {
    vi.useFakeTimers();
    repo.listDue.mockResolvedValue([]);

    service.start();
    service.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(repo.listDue).toHaveBeenCalledTimes(1);

    service.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(repo.listDue).toHaveBeenCalledTimes(1);
  });
});
