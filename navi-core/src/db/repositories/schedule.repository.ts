import { and, asc, desc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { DB } from '../client.js';
import { scheduledTasks } from '../schema.js';
import type { NewScheduledTask, ScheduledTask } from '../schema.js';

export type ScheduleUpdate = Partial<
  Pick<
    ScheduledTask,
    | 'title'
    | 'prompt'
    | 'scheduleKind'
    | 'ruleJson'
    | 'timezone'
    | 'targetSessionId'
    | 'notifyOnFinish'
    | 'enabled'
    | 'nextRunAt'
  >
>;

export interface ScheduleRunResult {
  lastRunAt: Date;
  lastRunStatus: 'success' | 'error' | 'skipped';
  lastRunSessionId?: string | null;
  lastRunError?: string | null;
  nextRunAt: Date | null;
  enabled?: boolean;
}

export interface ScheduleRepository {
  create(input: NewScheduledTask): Promise<ScheduledTask>;
  getById(id: string): Promise<ScheduledTask | undefined>;
  list(): Promise<ScheduledTask[]>;
  listDue(now: Date): Promise<ScheduledTask[]>;
  update(id: string, data: ScheduleUpdate): Promise<ScheduledTask | undefined>;
  recordRunResult(id: string, result: ScheduleRunResult): Promise<ScheduledTask | undefined>;
  delete(id: string): Promise<boolean>;
}

export class DrizzleScheduleRepository implements ScheduleRepository {
  constructor(private readonly db: DB) {}

  async create(input: NewScheduledTask): Promise<ScheduledTask> {
    await this.db.insert(scheduledTasks).values(input);
    const task = await this.getById(input.id);
    if (!task) {
      throw new Error('Failed to create scheduled task');
    }
    return task;
  }

  async getById(id: string): Promise<ScheduledTask | undefined> {
    return this.db.query.scheduledTasks.findFirst({
      where: eq(scheduledTasks.id, id),
    });
  }

  async list(): Promise<ScheduledTask[]> {
    return this.db.query.scheduledTasks.findMany({
      orderBy: [desc(scheduledTasks.createdAt)],
    });
  }

  async listDue(now: Date): Promise<ScheduledTask[]> {
    return this.db.query.scheduledTasks.findMany({
      where: and(
        eq(scheduledTasks.enabled, true),
        isNotNull(scheduledTasks.nextRunAt),
        lte(scheduledTasks.nextRunAt, now),
      ),
      orderBy: [asc(scheduledTasks.nextRunAt)],
    });
  }

  async update(id: string, data: ScheduleUpdate): Promise<ScheduledTask | undefined> {
    const updated = await this.db
      .update(scheduledTasks)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(eq(scheduledTasks.id, id))
      .returning()
      .get();
    return updated;
  }

  async recordRunResult(id: string, result: ScheduleRunResult): Promise<ScheduledTask | undefined> {
    const updates: Partial<typeof scheduledTasks.$inferInsert> = {
      lastRunAt: result.lastRunAt,
      lastRunStatus: result.lastRunStatus,
      lastRunSessionId: result.lastRunSessionId ?? null,
      lastRunError: result.lastRunError ?? null,
      nextRunAt: result.nextRunAt,
      updatedAt: new Date(),
      runCount: sql`COALESCE(${scheduledTasks.runCount}, 0) + 1` as unknown as number,
    };

    if (result.enabled !== undefined) {
      updates.enabled = result.enabled;
    }

    const updated = await this.db
      .update(scheduledTasks)
      .set(updates)
      .where(eq(scheduledTasks.id, id))
      .returning()
      .get();
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(scheduledTasks)
      .where(eq(scheduledTasks.id, id))
      .returning()
      .all();
    return deleted.length > 0;
  }
}
