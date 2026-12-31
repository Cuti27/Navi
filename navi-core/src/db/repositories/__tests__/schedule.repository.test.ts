import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DrizzleScheduleRepository } from '../schedule.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import type { NewScheduledTask } from '../../schema.js';

function buildTask(overrides: Partial<NewScheduledTask> = {}): NewScheduledTask {
  return {
    id: randomUUID(),
    title: 'Morning briefing',
    prompt: 'Summarize the day',
    scheduleKind: 'daily',
    ruleJson: { hour: 9, minute: 0 },
    timezone: 'UTC',
    enabled: true,
    nextRunAt: new Date('2026-01-02T09:00:00.000Z'),
    ...overrides,
  };
}

describe('DrizzleScheduleRepository', () => {
  let testDb: TestDb;
  let repo: DrizzleScheduleRepository;

  beforeEach(() => {
    testDb = createTestDb();
    repo = new DrizzleScheduleRepository(testDb.db);
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('creates and retrieves a scheduled task', async () => {
    const input = buildTask();
    const created = await repo.create(input);

    expect(created.id).toBe(input.id);
    expect(created.title).toBe('Morning briefing');
    expect(created.scheduleKind).toBe('daily');
    expect(created.ruleJson).toEqual({ hour: 9, minute: 0 });
    expect(created.runCount).toBe(0);

    const found = await repo.getById(input.id);
    expect(found?.id).toBe(input.id);
  });

  it('getById returns undefined for unknown id', async () => {
    expect(await repo.getById('missing')).toBeUndefined();
  });

  it('lists tasks and updates fields', async () => {
    const first = await repo.create(buildTask({ title: 'First' }));
    await repo.create(buildTask({ title: 'Second' }));

    const all = await repo.list();
    expect(all).toHaveLength(2);

    const updated = await repo.update(first.id, {
      title: 'Renamed',
      enabled: false,
      nextRunAt: null,
    });
    expect(updated?.title).toBe('Renamed');
    expect(updated?.enabled).toBe(false);
    expect(updated?.nextRunAt).toBeNull();
  });

  it('update returns undefined for unknown id', async () => {
    expect(await repo.update('missing', { title: 'x' })).toBeUndefined();
  });

  it('listDue returns only enabled tasks due at or before now ordered by nextRunAt', async () => {
    const now = new Date('2026-01-10T12:00:00.000Z');
    const dueLater = await repo.create(
      buildTask({ nextRunAt: new Date('2026-01-10T11:00:00.000Z') }),
    );
    const dueEarlier = await repo.create(
      buildTask({ nextRunAt: new Date('2026-01-10T10:00:00.000Z') }),
    );
    await repo.create(buildTask({ nextRunAt: new Date('2026-01-10T13:00:00.000Z') }));
    await repo.create(buildTask({ enabled: false, nextRunAt: new Date('2026-01-09T00:00:00Z') }));
    await repo.create(buildTask({ nextRunAt: null }));

    const due = await repo.listDue(now);
    expect(due.map((task) => task.id)).toEqual([dueEarlier.id, dueLater.id]);
  });

  it('recordRunResult increments runCount atomically and stores result fields', async () => {
    const input = buildTask();
    await repo.create(input);

    const first = await repo.recordRunResult(input.id, {
      lastRunAt: new Date('2026-01-02T09:00:00.000Z'),
      lastRunStatus: 'success',
      lastRunSessionId: 'session-1',
      nextRunAt: new Date('2026-01-03T09:00:00.000Z'),
    });
    expect(first?.runCount).toBe(1);
    expect(first?.lastRunStatus).toBe('success');
    expect(first?.lastRunSessionId).toBe('session-1');
    expect(first?.lastRunError).toBeNull();
    expect(first?.enabled).toBe(true);

    const second = await repo.recordRunResult(input.id, {
      lastRunAt: new Date('2026-01-03T09:00:00.000Z'),
      lastRunStatus: 'error',
      lastRunError: 'boom',
      nextRunAt: null,
      enabled: false,
    });
    expect(second?.runCount).toBe(2);
    expect(second?.lastRunStatus).toBe('error');
    expect(second?.lastRunError).toBe('boom');
    expect(second?.enabled).toBe(false);
    expect(second?.nextRunAt).toBeNull();
  });

  it('recordRunResult returns undefined for unknown id', async () => {
    const result = await repo.recordRunResult('missing', {
      lastRunAt: new Date(),
      lastRunStatus: 'skipped',
      nextRunAt: null,
    });
    expect(result).toBeUndefined();
  });

  it('deletes existing tasks and returns false for missing ones', async () => {
    const input = buildTask();
    await repo.create(input);

    expect(await repo.delete(input.id)).toBe(true);
    expect(await repo.getById(input.id)).toBeUndefined();
    expect(await repo.delete(input.id)).toBe(false);
  });
});
