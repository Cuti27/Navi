import type { ScheduledTask } from '../db/schema.js';
import type { ScheduleRepository } from '../db/repositories/schedule.repository.js';
import { computeNextRunAt } from './schedule-calculator.js';

export class ScheduleConflictError extends Error {
  readonly status = 409;

  constructor(message = 'Schedule is already running') {
    super(message);
    this.name = 'ScheduleConflictError';
  }
}

export class ScheduleNotFoundError extends Error {
  readonly status = 404;

  constructor(message = 'Schedule not found') {
    super(message);
    this.name = 'ScheduleNotFoundError';
  }
}

export interface SchedulerServiceOptions {
  scheduleRepository: ScheduleRepository;
  onExecuteTask: (
    task: ScheduledTask,
  ) => Promise<{ sessionId?: string | null; status?: 'success' | 'skipped' } | void>;
  pollIntervalMs?: number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class SchedulerService {
  private readonly scheduleRepository: ScheduleRepository;
  private readonly onExecuteTask: SchedulerServiceOptions['onExecuteTask'];
  private readonly pollIntervalMs: number;
  private readonly runningTaskIds = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: SchedulerServiceOptions) {
    this.scheduleRepository = options.scheduleRepository;
    this.onExecuteTask = options.onExecuteTask;
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) {
      return;
    }
    clearInterval(this.timer);
    this.timer = null;
  }

  isRunning(taskId: string): boolean {
    return this.runningTaskIds.has(taskId);
  }

  async tick(
    now: Date = new Date(),
  ): Promise<{ checked: number; executed: number; skipped: number; failed: number }> {
    const due = await this.scheduleRepository.listDue(now);
    let executed = 0;
    let skipped = 0;
    let failed = 0;

    for (const task of due) {
      if (this.runningTaskIds.has(task.id)) {
        skipped++;
        continue;
      }

      this.runningTaskIds.add(task.id);

      let nextRunAt: Date | null = null;
      let enabled = task.enabled;

      if (task.scheduleKind === 'once') {
        nextRunAt = null;
        enabled = false;
      } else {
        try {
          nextRunAt = computeNextRunAt(task.scheduleKind, task.ruleJson, task.timezone, now);
        } catch {
          nextRunAt = null;
        }
      }

      try {
        const result = await this.onExecuteTask(task);
        const status = result?.status ?? 'success';
        await this.scheduleRepository.recordRunResult(task.id, {
          lastRunAt: now,
          lastRunStatus: status,
          lastRunSessionId: result?.sessionId ?? null,
          lastRunError: null,
          nextRunAt,
          enabled,
        });
        if (status === 'skipped') {
          skipped++;
        } else {
          executed++;
        }
      } catch (err) {
        failed++;
        await this.scheduleRepository.recordRunResult(task.id, {
          lastRunAt: now,
          lastRunStatus: 'error',
          lastRunError: errorMessage(err),
          nextRunAt,
          enabled,
        });
      } finally {
        this.runningTaskIds.delete(task.id);
      }
    }

    return { checked: due.length, executed, skipped, failed };
  }

  async runNow(id: string, now: Date = new Date()): Promise<ScheduledTask> {
    const task = await this.scheduleRepository.getById(id);
    if (!task) {
      throw new ScheduleNotFoundError(`Schedule not found: ${id}`);
    }
    if (this.runningTaskIds.has(id)) {
      throw new ScheduleConflictError(`Schedule is already running: ${id}`);
    }

    this.runningTaskIds.add(id);
    try {
      const result = await this.onExecuteTask(task);
      const status = result?.status ?? 'success';
      const updated = await this.scheduleRepository.recordRunResult(id, {
        lastRunAt: now,
        lastRunStatus: status,
        lastRunSessionId: result?.sessionId ?? null,
        lastRunError: null,
        nextRunAt: task.nextRunAt,
        enabled: task.enabled,
      });
      return updated ?? task;
    } catch (err) {
      await this.scheduleRepository.recordRunResult(id, {
        lastRunAt: now,
        lastRunStatus: 'error',
        lastRunError: errorMessage(err),
        nextRunAt: task.nextRunAt,
        enabled: task.enabled,
      });
      throw err;
    } finally {
      this.runningTaskIds.delete(id);
    }
  }
}
