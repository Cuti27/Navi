import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import type { ScheduledTask, Session } from '~/lib/types';

const mockApi = vi.hoisted(() => ({
  getSchedules: vi.fn(),
  getSessions: vi.fn(),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  runScheduleNow: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 'task-1',
    title: 'Informe diario',
    prompt: 'Resume el estado del proyecto',
    scheduleKind: 'daily',
    ruleJson: { hour: 9, minute: 0 },
    timezone: 'Europe/Madrid',
    targetSessionId: null,
    notifyOnFinish: false,
    enabled: true,
    nextRunAt: '2026-12-31T08:00:00.000Z',
    lastRunAt: '2026-12-30T08:00:00.000Z',
    lastRunStatus: 'success',
    lastRunSessionId: 'sess-last',
    lastRunError: null,
    runCount: 3,
    createdBy: 'user',
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

function buildSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess-1',
    title: 'Conversación base',
    contextSummary: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

describe('schedules page', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getSchedules.mockResolvedValue([buildTask()]);
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    mockApi.createSchedule.mockImplementation(async (input) =>
      buildTask({
        id: 'task-new',
        ...input,
        ruleJson: input.rule ?? null,
        enabled: true,
        runCount: 0,
        lastRunAt: null,
        lastRunStatus: null,
        lastRunSessionId: null,
        nextRunAt: '2026-12-31T09:00:00.000Z',
      }),
    );
    mockApi.updateSchedule.mockImplementation(async (id, body) => ({
      ...buildTask(),
      id,
      ...body,
    }));
    mockApi.deleteSchedule.mockResolvedValue(undefined);
    mockApi.runScheduleNow.mockResolvedValue(
      buildTask({ runCount: 4, lastRunStatus: 'success', lastRunSessionId: 'sess-run' }),
    );
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('renders scheduled tasks with Spanish cadences, status badges, run counts and session links', async () => {
    mockApi.getSchedules.mockResolvedValue([
      buildTask({
        id: 'daily',
        title: 'Diario',
        scheduleKind: 'daily',
        ruleJson: { hour: 9, minute: 0 },
        lastRunStatus: 'success',
        runCount: 5,
        lastRunSessionId: 'sess-daily',
      }),
      buildTask({
        id: 'weekdays',
        title: 'Laborables',
        scheduleKind: 'weekdays',
        ruleJson: { hour: 8, minute: 30 },
        lastRunStatus: 'error',
        lastRunError: 'Fallo de red',
      }),
      buildTask({
        id: 'weekly',
        title: 'Semanal',
        scheduleKind: 'weekly',
        ruleJson: { hour: 10, minute: 0, dayOfWeek: 1 },
        lastRunStatus: 'skipped',
      }),
      buildTask({
        id: 'monthly',
        title: 'Mensual',
        scheduleKind: 'monthly',
        ruleJson: { hour: 9, minute: 0, dayOfMonth: 1 },
        lastRunStatus: null,
        lastRunSessionId: null,
      }),
      buildTask({
        id: 'once',
        title: 'Una vez',
        scheduleKind: 'once',
        ruleJson: null,
        lastRunStatus: null,
        lastRunSessionId: null,
      }),
    ]);

    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    expect(wrapper.text()).toContain('AUTOMATION // SCHEDULES');
    expect(wrapper.find('h1').text()).toContain('Programadas');
    expect(wrapper.find('[data-testid="schedules-back"]').attributes('href')).toBe('/');
    expect(wrapper.find('[data-testid="schedules-refresh"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="new-schedule-button"]').exists()).toBe(true);

    expect(wrapper.find('[data-testid="schedule-card-daily"]').text()).toContain('Diario · 09:00');
    expect(wrapper.find('[data-testid="schedule-card-weekdays"]').text()).toContain(
      'Laborables · 08:30',
    );
    expect(wrapper.find('[data-testid="schedule-card-weekly"]').text()).toContain(
      'Semanal · lun 10:00',
    );
    expect(wrapper.find('[data-testid="schedule-card-monthly"]').text()).toContain(
      'Mensual · día 1 09:00',
    );
    expect(wrapper.find('[data-testid="schedule-card-once"]').text()).toContain('Una vez');
    expect(wrapper.find('[data-testid="schedule-card-daily"]').text()).toContain('Europe/Madrid');

    expect(wrapper.find('[data-testid="schedule-status-daily"]').text()).toBe('OK');
    expect(wrapper.find('[data-testid="schedule-status-weekdays"]').text()).toBe('ERROR');
    expect(wrapper.find('[data-testid="schedule-status-weekly"]').text()).toBe('OMITIDA');
    expect(wrapper.find('[data-testid="schedule-status-monthly"]').exists()).toBe(false);

    expect(wrapper.find('[data-testid="schedule-runcount-daily"]').text()).toBe('5');
    expect(wrapper.find('[data-testid="schedule-runcount-daily"]').classes()).toContain(
      'tabular-nums',
    );
    expect(wrapper.find('[data-testid="schedule-last-session-daily"]').attributes('href')).toBe(
      '/chat/sess-daily',
    );
    expect(wrapper.find('[data-testid="schedule-card-weekdays"]').text()).toContain('Fallo de red');

    const toggle = wrapper.find('[data-testid="schedule-toggle-daily"]');
    expect(toggle.attributes('role')).toBe('switch');
    expect(toggle.attributes('aria-checked')).toBe('true');
  });

  it('toggles a task enabled state through updateSchedule', async () => {
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="schedule-toggle-task-1"]').trigger('click');
    await flushPromises();

    expect(mockApi.updateSchedule).toHaveBeenCalledWith('task-1', { enabled: false });
    expect(wrapper.find('[data-testid="schedule-toggle-task-1"]').attributes('aria-checked')).toBe(
      'false',
    );
  });

  it('runs a task now and reports 409 conflicts inline', async () => {
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="schedule-run-now-task-1"]').trigger('click');
    await flushPromises();

    expect(mockApi.runScheduleNow).toHaveBeenCalledWith('task-1');
    expect(wrapper.find('[data-testid="schedule-runcount-task-1"]').text()).toBe('4');
    expect(wrapper.find('[data-testid="schedule-status-task-1"]').text()).toBe('OK');
    expect(wrapper.find('[data-testid="schedule-last-session-task-1"]').attributes('href')).toBe(
      '/chat/sess-run',
    );

    mockApi.runScheduleNow.mockRejectedValueOnce({ statusCode: 409 });
    await wrapper.find('[data-testid="schedule-run-now-task-1"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="schedule-error-task-1"]').text()).toContain(
      'ya se está ejecutando',
    );
  });

  it('creates a weekly task from the inline form with conditional fields', async () => {
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="new-schedule-button"]').trigger('click');
    expect(wrapper.find('[data-testid="schedule-form"]').exists()).toBe(true);

    await wrapper.find('[data-testid="schedule-title-input"]').setValue('Revisión semanal');
    await wrapper.find('[data-testid="schedule-prompt-input"]').setValue('Revisa las tareas');
    await wrapper.find('[data-testid="schedule-kind-select"]').setValue('weekly');

    expect(wrapper.find('[data-testid="schedule-once-at-input"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="schedule-day-of-month-input"]').exists()).toBe(false);

    await wrapper.find('[data-testid="schedule-hour-input"]').setValue('10');
    await wrapper.find('[data-testid="schedule-minute-input"]').setValue('30');
    await wrapper.find('[data-testid="schedule-day-of-week-select"]').setValue('2');
    await wrapper.find('[data-testid="schedule-timezone-input"]').setValue('Europe/Madrid');
    await wrapper.find('[data-testid="schedule-target-session-select"]').setValue('sess-1');
    await wrapper.find('[data-testid="schedule-notify-checkbox"]').setValue(true);

    await wrapper.find('[data-testid="schedule-form"] form').trigger('submit');
    await flushPromises();

    expect(mockApi.createSchedule).toHaveBeenCalledWith({
      title: 'Revisión semanal',
      prompt: 'Revisa las tareas',
      scheduleKind: 'weekly',
      rule: { hour: 10, minute: 30, dayOfWeek: 2 },
      timezone: 'Europe/Madrid',
      targetSessionId: 'sess-1',
      notifyOnFinish: true,
    });
    expect(wrapper.find('[data-testid="schedule-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="schedule-card-task-new"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="schedule-card-task-new"]').text()).toContain(
      'Semanal · mar 10:30',
    );
  });

  it('shows onceAt only for once schedules and sends an ISO date', async () => {
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="new-schedule-button"]').trigger('click');
    await wrapper.find('[data-testid="schedule-title-input"]').setValue('Ejecución única');
    await wrapper.find('[data-testid="schedule-prompt-input"]').setValue('Haz una cosa');
    await wrapper.find('[data-testid="schedule-kind-select"]').setValue('once');

    expect(wrapper.find('[data-testid="schedule-hour-input"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="schedule-day-of-week-select"]').exists()).toBe(false);

    await wrapper.find('[data-testid="schedule-once-at-input"]').setValue('2026-12-31T10:00');
    await wrapper.find('[data-testid="schedule-form"] form').trigger('submit');
    await flushPromises();

    const payload = mockApi.createSchedule.mock.calls[0]![0];
    expect(payload.scheduleKind).toBe('once');
    expect(payload.rule).toBeNull();
    expect(payload.onceAt).toBe(new Date('2026-12-31T10:00').toISOString());
  });

  it('preloads and updates a task from the inline edit form', async () => {
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="schedule-edit-task-1"]').trigger('click');
    expect(wrapper.find('[data-testid="schedule-form"]').exists()).toBe(true);
    expect(
      (wrapper.find('[data-testid="schedule-title-input"]').element as HTMLInputElement).value,
    ).toBe('Informe diario');
    expect(
      (wrapper.find('[data-testid="schedule-prompt-input"]').element as HTMLTextAreaElement).value,
    ).toBe('Resume el estado del proyecto');
    expect(
      (wrapper.find('[data-testid="schedule-hour-input"]').element as HTMLInputElement).value,
    ).toBe('09');
    expect(
      (wrapper.find('[data-testid="schedule-minute-input"]').element as HTMLInputElement).value,
    ).toBe('00');

    await wrapper.find('[data-testid="schedule-title-input"]').setValue('Informe actualizado');
    await wrapper.find('[data-testid="schedule-form"] form').trigger('submit');
    await flushPromises();

    expect(mockApi.updateSchedule).toHaveBeenCalledWith('task-1', {
      title: 'Informe actualizado',
      prompt: 'Resume el estado del proyecto',
      scheduleKind: 'daily',
      rule: { hour: 9, minute: 0 },
      timezone: 'Europe/Madrid',
      targetSessionId: null,
      notifyOnFinish: false,
    });
    expect(wrapper.find('[data-testid="schedule-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="schedule-card-task-1"]').text()).toContain(
      'Informe actualizado',
    );
  });

  it('deletes a task with inline confirmation and never calls window.confirm', async () => {
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmSpy);
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    await wrapper.find('[data-testid="schedule-delete-task-1"]').trigger('click');
    expect(wrapper.find('[data-testid="confirm-delete-task-1"]').exists()).toBe(true);
    expect(confirmSpy).not.toHaveBeenCalled();

    await wrapper.find('[data-testid="cancel-delete-button-task-1"]').trigger('click');
    expect(wrapper.find('[data-testid="confirm-delete-task-1"]').exists()).toBe(false);
    expect(mockApi.deleteSchedule).not.toHaveBeenCalled();

    await wrapper.find('[data-testid="schedule-delete-task-1"]').trigger('click');
    await wrapper.find('[data-testid="confirm-delete-button-task-1"]').trigger('click');
    await flushPromises();

    expect(mockApi.deleteSchedule).toHaveBeenCalledWith('task-1');
    expect(wrapper.find('[data-testid="schedule-card-task-1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="schedules-empty"]').exists()).toBe(true);
    vi.unstubAllGlobals();
  });

  it('shows inline backend errors for 400 and empty states', async () => {
    mockApi.getSchedules.mockResolvedValueOnce([]);
    const { default: SchedulesPage } = await import('../../pages/schedules.vue');
    const wrapper = await mountSuspended(SchedulesPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="schedules-empty"]').exists()).toBe(true);

    mockApi.createSchedule.mockRejectedValueOnce({
      statusCode: 400,
      data: { error: 'Invalid timezone: Mars/Olympus' },
    });

    await wrapper.find('[data-testid="new-schedule-button"]').trigger('click');
    await wrapper.find('[data-testid="schedule-title-input"]').setValue('Tarea inválida');
    await wrapper.find('[data-testid="schedule-prompt-input"]').setValue('Prompt');
    await wrapper.find('[data-testid="schedule-form"] form').trigger('submit');
    await flushPromises();

    expect(wrapper.find('[data-testid="schedule-form"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="schedule-form-error"]').text()).toContain(
      'Invalid timezone: Mars/Olympus',
    );
  });
});
