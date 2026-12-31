import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ScheduledTask } from '../../../db/schema.js';
import type { ScheduleRepository } from '../../../db/repositories/schedule.repository.js';
import {
  ScheduleConflictError,
  ScheduleNotFoundError,
  type SchedulerService,
} from '../../../schedules/scheduler-service.js';
import { createScheduleRoute } from '../schedule.route.js';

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
    nextRunAt: new Date('2099-01-02T09:00:00.000Z'),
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
    list: vi.fn().mockResolvedValue([]),
    listDue: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
    recordRunResult: vi.fn(),
    delete: vi.fn().mockResolvedValue(false),
  };
}

function asRepository(mock: ReturnType<typeof createMockRepository>): ScheduleRepository {
  return mock as unknown as ScheduleRepository;
}

describe('createScheduleRoute', () => {
  let repo: ReturnType<typeof createMockRepository>;
  let app: ReturnType<typeof createScheduleRoute>;

  beforeEach(() => {
    repo = createMockRepository();
    app = createScheduleRoute(asRepository(repo));
  });

  it('GET /schedules returns the task list', async () => {
    const task = buildTask();
    repo.list.mockResolvedValue([task]);

    const res = await app.request('/schedules');
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, unknown>>;
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(task.id);
  });

  it('POST /schedules creates a recurrent task and returns 201', async () => {
    repo.create.mockImplementation(async (input: { [key: string]: unknown }) =>
      buildTask(input as Partial<ScheduledTask>),
    );

    const res = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Daily',
        prompt: 'Prompt',
        scheduleKind: 'daily',
        rule: { hour: 9, minute: 0 },
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.title).toBe('Daily');
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleKind: 'daily',
        timezone: 'UTC',
        createdBy: 'user',
        enabled: true,
        nextRunAt: expect.any(Date),
      }),
    );
  });

  it('POST /schedules accepts a future onceAt', async () => {
    repo.create.mockImplementation(async (input: { [key: string]: unknown }) =>
      buildTask(input as Partial<ScheduledTask>),
    );

    const res = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Once',
        prompt: 'Prompt',
        scheduleKind: 'once',
        timezone: 'UTC',
        onceAt: '2099-01-01T10:00:00.000Z',
      }),
    });

    expect(res.status).toBe(201);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleKind: 'once',
        nextRunAt: new Date('2099-01-01T10:00:00.000Z'),
      }),
    );
  });

  it('POST /schedules rejects invalid timezone, rule and onceAt with 400', async () => {
    const invalidTimezone = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad',
        prompt: 'Prompt',
        scheduleKind: 'daily',
        rule: { hour: 9, minute: 0 },
        timezone: 'Bad/Zone',
      }),
    });
    expect(invalidTimezone.status).toBe(400);

    const invalidRule = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad',
        prompt: 'Prompt',
        scheduleKind: 'weekly',
        rule: { hour: 9, minute: 0 },
      }),
    });
    expect(invalidRule.status).toBe(400);

    const pastOnceAt = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad',
        prompt: 'Prompt',
        scheduleKind: 'once',
        onceAt: '2000-01-01T00:00:00.000Z',
      }),
    });
    expect(pastOnceAt.status).toBe(400);

    const missingOnceAt = await app.request('/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad',
        prompt: 'Prompt',
        scheduleKind: 'once',
      }),
    });
    expect(missingOnceAt.status).toBe(400);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('PATCH /schedules/:id updates and recalculates nextRunAt', async () => {
    const existing = buildTask();
    repo.getById.mockResolvedValue(existing);
    repo.update.mockImplementation(async (_id: string, data: Partial<ScheduledTask>) => ({
      ...existing,
      ...data,
    }));

    const res = await app.request(`/schedules/${existing.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Renamed',
        rule: { hour: 10, minute: 30 },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.title).toBe('Renamed');
    expect(repo.update).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({
        title: 'Renamed',
        ruleJson: { hour: 10, minute: 30 },
        nextRunAt: expect.any(Date),
      }),
    );
  });

  it('PATCH /schedules/:id returns 400 for invalid timezone or rule', async () => {
    const existing = buildTask();
    repo.getById.mockResolvedValue(existing);

    const invalidTimezone = await app.request(`/schedules/${existing.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ timezone: 'Bad/Zone' }),
    });
    expect(invalidTimezone.status).toBe(400);

    const invalidRule = await app.request(`/schedules/${existing.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scheduleKind: 'weekly',
        rule: { hour: 10, minute: 0 },
      }),
    });
    expect(invalidRule.status).toBe(400);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('PATCH /schedules/:id returns 404 for unknown tasks', async () => {
    repo.getById.mockResolvedValue(undefined);
    const res = await app.request('/schedules/missing', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Nope' }),
    });
    expect(res.status).toBe(404);
  });

  it('DELETE /schedules/:id returns 204 and 404 appropriately', async () => {
    repo.delete.mockResolvedValueOnce(true);
    const deleted = await app.request('/schedules/task-1', { method: 'DELETE' });
    expect(deleted.status).toBe(204);

    repo.delete.mockResolvedValueOnce(false);
    const missing = await app.request('/schedules/missing', { method: 'DELETE' });
    expect(missing.status).toBe(404);
  });

  it('POST /schedules/:id/run-now returns 503 when no scheduler service is provided', async () => {
    const res = await app.request('/schedules/task-1/run-now', { method: 'POST' });
    expect(res.status).toBe(503);
  });

  it('POST /schedules/:id/run-now returns the updated task, 404 and 409', async () => {
    const updated = buildTask({ lastRunStatus: 'success', runCount: 1 });
    const scheduler = {
      runNow: vi.fn().mockResolvedValue(updated),
    } as unknown as SchedulerService;
    const routeApp = createScheduleRoute(asRepository(repo), scheduler);

    const ok = await routeApp.request(`/schedules/${updated.id}/run-now`, { method: 'POST' });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as Record<string, unknown>;
    expect(body.runCount).toBe(1);

    vi.mocked(scheduler.runNow).mockRejectedValueOnce(
      new ScheduleNotFoundError('Schedule not found'),
    );
    const notFound = await routeApp.request('/schedules/missing/run-now', { method: 'POST' });
    expect(notFound.status).toBe(404);

    vi.mocked(scheduler.runNow).mockRejectedValueOnce(new ScheduleConflictError('Already running'));
    const conflict = await routeApp.request(`/schedules/${updated.id}/run-now`, {
      method: 'POST',
    });
    expect(conflict.status).toBe(409);
  });
});
