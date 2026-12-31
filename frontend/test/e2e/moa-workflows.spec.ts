import { test, expect, type BrowserContext, type Page } from '@playwright/test';

interface ApprovalFixture {
  id: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
  description: string;
  status: 'pending';
  createdAt: string;
  sessionTitle: string;
}

interface QuestionFixture {
  id: string;
  sessionId: string;
  title: string;
  prompt: string;
  options: Array<{ id: string; label: string; description?: string }>;
  recommendedOptionId: string | null;
  allowFreeText: boolean;
  requiresTap: boolean;
  status: 'open' | 'answered' | 'dismissed' | 'withdrawn';
  createdAt: string;
  sessionTitle: string;
}

interface SessionFixture {
  id: string;
  title: string;
  contextSummary: null;
  createdAt: string;
  updatedAt: string;
  lastAssistantMessageAt?: string;
  unread?: boolean;
}

interface ScheduleFixture {
  id: string;
  title: string;
  prompt: string;
  scheduleKind: 'once' | 'daily' | 'weekdays' | 'weekly' | 'monthly';
  ruleJson: { hour: number; minute: number; dayOfWeek?: number; dayOfMonth?: number } | null;
  timezone: string;
  targetSessionId: string | null;
  notifyOnFinish: boolean;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'error' | 'skipped' | null;
  lastRunSessionId: string | null;
  lastRunError: string | null;
  runCount: number;
  createdBy: 'user' | 'agent';
  createdAt: string;
  updatedAt: string;
}

function buildApproval(overrides: Partial<ApprovalFixture> = {}): ApprovalFixture {
  return {
    id: 'approval-1',
    sessionId: 's1',
    toolCallId: 'tc-1',
    toolName: 'run_shell',
    input: { command: 'ls -la' },
    description: 'Ejecutar un comando en el proyecto',
    status: 'pending',
    createdAt: '2026-12-30T09:00:00.000Z',
    sessionTitle: 'Sesión de proyecto',
    ...overrides,
  };
}

function buildQuestion(overrides: Partial<QuestionFixture> = {}): QuestionFixture {
  return {
    id: 'q1',
    sessionId: 's1',
    title: '¿Qué entorno usamos?',
    prompt: 'Elige una opción para continuar.',
    options: [
      { id: 'opt-1', label: 'Entorno principal', description: 'Usa la configuración activa' },
      { id: 'opt-2', label: 'Entorno de pruebas' },
    ],
    recommendedOptionId: 'opt-1',
    allowFreeText: true,
    requiresTap: true,
    status: 'open',
    createdAt: '2026-12-30T09:00:00.000Z',
    sessionTitle: 'Sesión de proyecto',
    ...overrides,
  };
}

function buildSchedule(overrides: Partial<ScheduleFixture> = {}): ScheduleFixture {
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
    lastRunSessionId: 's1',
    lastRunError: null,
    runCount: 2,
    createdBy: 'user',
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

async function mockNaviApi(page: Page) {
  const sessions: SessionFixture[] = [
    {
      id: 's1',
      title: 'Sesión de proyecto',
      contextSummary: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-30T09:00:00.000Z',
    },
    {
      id: 's2',
      title: 'Resumen terminado',
      contextSummary: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      lastAssistantMessageAt: '2026-12-30T10:00:00.000Z',
      unread: true,
    },
  ];
  const approvals: ApprovalFixture[] = [buildApproval()];
  const questions: QuestionFixture[] = [buildQuestion()];
  const unreadSessions: SessionFixture[] = [
    {
      id: 's2',
      title: 'Resumen terminado',
      contextSummary: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      lastAssistantMessageAt: '2026-12-30T10:00:00.000Z',
      unread: true,
    },
  ];
  const schedules: ScheduleFixture[] = [buildSchedule()];
  let scheduleSequence = 1;

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const relative = url.pathname.replace(/^\/api\/v1/, '');

    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = request.postDataJSON();
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      // Ignore requests without a JSON body.
    }

    const json = async (data: unknown, status = 200) => {
      await route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    };

    if (method === 'GET' && relative === '/for-you') {
      await json({
        approvals,
        questions,
        unreadSessions,
        counts: {
          approvals: approvals.length,
          questions: questions.length,
          unreadSessions: unreadSessions.length,
          total: approvals.length + questions.length + unreadSessions.length,
        },
      });
      return;
    }

    if (method === 'POST' && relative === '/chat/approvals') {
      const responses = Array.isArray(body.responses)
        ? (body.responses as Array<{ approvalId?: string }>)
        : [];
      for (const response of responses) {
        const index = approvals.findIndex((item) => item.id === response.approvalId);
        if (index >= 0) approvals.splice(index, 1);
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'event: done\ndata: {"reason":"complete","pendingCount":0}\n\n',
      });
      return;
    }

    if (method === 'POST' && /^\/questions\/[^/]+\/answer$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const index = questions.findIndex((item) => item.id === id);
      const current = index >= 0 ? questions.splice(index, 1)[0]! : buildQuestion({ id });
      await json({
        question: { ...current, status: 'answered' },
        formattedReply: 'Respuesta registrada',
        continued: false,
      });
      return;
    }

    if (method === 'POST' && /^\/questions\/[^/]+\/dismiss$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const index = questions.findIndex((item) => item.id === id);
      const current = index >= 0 ? questions.splice(index, 1)[0]! : buildQuestion({ id });
      await json({ question: { ...current, status: 'dismissed' } });
      return;
    }

    if (method === 'POST' && /^\/sessions\/[^/]+\/mark-read$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const index = unreadSessions.findIndex((item) => item.id === id);
      if (index >= 0) unreadSessions.splice(index, 1);
      await json({ sessionId: id, lastReadAt: new Date().toISOString() });
      return;
    }

    if (method === 'GET' && relative === '/sessions') {
      await json(sessions);
      return;
    }

    if (method === 'GET' && relative === '/sessions/events') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: '',
      });
      return;
    }

    if (method === 'GET' && /^\/sessions\/[^/]+$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const session = sessions.find((item) => item.id === id) ?? sessions[0]!;
      await json({ session, messages: [] });
      return;
    }

    if (method === 'GET' && /^\/sessions\/[^/]+\/questions$/.test(relative)) {
      await json([]);
      return;
    }

    if (method === 'GET' && /^\/sessions\/[^/]+\/artifacts$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      await json({ sessionId: id, files: [], prototypes: [] });
      return;
    }

    if (method === 'GET' && relative === '/providers/status') {
      await json({
        assistant: { provider: 'openai', model: 'test-model', baseUrl: null },
        coder: { provider: 'openai', model: 'test-model', baseUrl: null, inherited: true },
        fallback: null,
        supportedProviders: ['openai'],
      });
      return;
    }

    if (method === 'GET' && relative === '/chat/approvals') {
      await json([]);
      return;
    }

    if (method === 'GET' && /^\/chat\/[^/]+\/queue$/.test(relative)) {
      await json({ items: [], count: 0 });
      return;
    }

    if (method === 'GET' && relative === '/search') {
      const query = url.searchParams.get('q') ?? '';
      await json({
        query,
        sessions: [
          {
            sessionId: 's1',
            title: 'Sesión de proyecto',
            excerpt: `...«${query}»...`,
            score: 1,
            updatedAt: '2026-12-30T09:00:00.000Z',
          },
        ],
        messages: [
          {
            messageId: 'm1',
            sessionId: 's2',
            sessionTitle: 'Resumen terminado',
            role: 'assistant',
            excerpt: `La «${query}» inicial`,
            score: 1,
            createdAt: '2026-12-30T10:00:00.000Z',
          },
        ],
      });
      return;
    }

    if (method === 'GET' && relative === '/schedules') {
      await json(schedules);
      return;
    }

    if (method === 'POST' && relative === '/schedules') {
      const kind = (body.scheduleKind as ScheduleFixture['scheduleKind']) ?? 'daily';
      scheduleSequence += 1;
      const created: ScheduleFixture = buildSchedule({
        id: `task-${scheduleSequence}`,
        title: typeof body.title === 'string' ? body.title : 'Tarea',
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        scheduleKind: kind,
        ruleJson:
          body.rule && typeof body.rule === 'object'
            ? (body.rule as ScheduleFixture['ruleJson'])
            : null,
        timezone: typeof body.timezone === 'string' ? body.timezone : 'UTC',
        targetSessionId: typeof body.targetSessionId === 'string' ? body.targetSessionId : null,
        notifyOnFinish: Boolean(body.notifyOnFinish),
        enabled: true,
        lastRunAt: null,
        lastRunStatus: null,
        lastRunSessionId: null,
        lastRunError: null,
        runCount: 0,
      });
      schedules.push(created);
      await json(created, 201);
      return;
    }

    if (method === 'PATCH' && /^\/schedules\/[^/]+$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const task = schedules.find((item) => item.id === id);
      if (!task) {
        await json({ error: 'Schedule not found' }, 404);
        return;
      }
      if (typeof body.title === 'string') task.title = body.title;
      if (typeof body.prompt === 'string') task.prompt = body.prompt;
      if (typeof body.scheduleKind === 'string') {
        task.scheduleKind = body.scheduleKind as ScheduleFixture['scheduleKind'];
      }
      if ('rule' in body) {
        task.ruleJson =
          body.rule && typeof body.rule === 'object'
            ? (body.rule as ScheduleFixture['ruleJson'])
            : null;
      }
      if (typeof body.timezone === 'string') task.timezone = body.timezone;
      if ('targetSessionId' in body) {
        task.targetSessionId =
          typeof body.targetSessionId === 'string' ? body.targetSessionId : null;
      }
      if (typeof body.notifyOnFinish === 'boolean') task.notifyOnFinish = body.notifyOnFinish;
      if (typeof body.enabled === 'boolean') task.enabled = body.enabled;
      task.updatedAt = new Date().toISOString();
      await json(task);
      return;
    }

    if (method === 'DELETE' && /^\/schedules\/[^/]+$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const index = schedules.findIndex((item) => item.id === id);
      if (index >= 0) schedules.splice(index, 1);
      await route.fulfill({ status: 204 });
      return;
    }

    if (method === 'POST' && /^\/schedules\/[^/]+\/run-now$/.test(relative)) {
      const id = decodeURIComponent(relative.split('/')[2] ?? '');
      const task = schedules.find((item) => item.id === id);
      if (!task) {
        await json({ error: 'Schedule not found' }, 404);
        return;
      }
      task.runCount += 1;
      task.lastRunAt = new Date().toISOString();
      task.lastRunStatus = 'success';
      task.lastRunSessionId = 's1';
      task.lastRunError = null;
      await json(task);
      return;
    }

    await json({});
  });
}

async function authenticate(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('navi-token', 'test-token');
  });
}

async function expectNoHorizontalScroll(page: Page) {
  const metrics = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);
  expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.viewportWidth);
}

async function pressSearchShortcut(page: Page) {
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${modifier}+k`);
}

async function setupPage(context: BrowserContext, page: Page) {
  await context.addCookies([
    { name: 'navi-token', value: 'test-token', domain: 'localhost', path: '/' },
  ]);
  await authenticate(page);
  await mockNaviApi(page);
}

test.describe('inbox, schedules and global search (desktop)', () => {
  test.beforeEach(async ({ context, page }) => {
    await setupPage(context, page);
  });

  test('for-you renders sections and resolves question, approval and unread items', async ({
    page,
  }) => {
    await page.goto('/for-you');
    await expect(page.getByRole('heading', { name: 'Para ti' })).toBeVisible();
    await expect(page.getByText('INBOX // FOR YOU')).toBeVisible();
    await expect(page.getByTestId('for-you-count-total')).toHaveText('3');

    await expect(page.getByTestId('approval-card-approval-1')).toBeVisible();
    await expect(page.getByTestId('approval-card-approval-1')).toContainText('run_shell');
    await expect(page.getByTestId('question-card-q1')).toBeVisible();
    await expect(page.getByText('RECOMENDADA')).toBeVisible();
    await expect(page.getByTestId('unread-card-s2')).toBeVisible();

    await expect(page.getByTestId('question-answer-q1')).toBeDisabled();
    await page.getByTestId('question-option-q1-opt-1').click();
    await expect(page.getByTestId('question-answer-q1')).toBeEnabled();
    await page.getByTestId('question-answer-q1').click();
    await expect(page.getByTestId('question-card-q1')).toHaveCount(0);

    await page.getByTestId('approve-button-approval-1').click();
    await expect(page.getByTestId('approval-card-approval-1')).toHaveCount(0);

    await page.getByTestId('mark-read-s2').click();
    await expect(page.getByTestId('unread-card-s2')).toHaveCount(0);
    await expect(page.getByTestId('for-you-empty')).toBeVisible();
  });

  test('schedules lists cadences, toggles, runs now, creates and deletes inline', async ({
    page,
  }) => {
    await page.goto('/schedules');
    await expect(page.getByRole('heading', { name: 'Programadas' })).toBeVisible();
    await expect(page.getByTestId('schedule-card-task-1')).toContainText('Diario · 09:00');
    await expect(page.getByTestId('schedule-status-task-1')).toHaveText('OK');

    const toggle = page.getByTestId('schedule-toggle-task-1');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await page.getByTestId('schedule-run-now-task-1').click();
    await expect(page.getByTestId('schedule-runcount-task-1')).toHaveText('3');

    await page.getByTestId('new-schedule-button').click();
    await expect(page.getByTestId('schedule-form')).toBeVisible();
    await page.getByTestId('schedule-title-input').fill('Revisión semanal');
    await page.getByTestId('schedule-prompt-input').fill('Revisa las tareas pendientes');
    await page.getByTestId('schedule-kind-select').selectOption('weekly');
    await page.getByTestId('schedule-hour-input').fill('08');
    await page.getByTestId('schedule-minute-input').fill('15');
    await page.getByTestId('schedule-day-of-week-select').selectOption('3');
    await page.getByTestId('schedule-save-button').click();

    await expect(page.getByTestId('schedule-form')).toHaveCount(0);
    const newCard = page.locator('[data-testid^="schedule-card-"]').filter({
      hasText: 'Revisión semanal',
    });
    await expect(newCard).toContainText('Semanal · mié 08:15');

    await newCard.getByRole('button', { name: 'Borrar' }).click();
    await expect(newCard.getByText('¿Borrar esta tarea programada?')).toBeVisible();
    await newCard.getByRole('button', { name: 'Confirmar' }).click();
    await expect(newCard).toHaveCount(0);
  });

  test('global search opens with Cmd/Ctrl+K, highlights matches and navigates', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('home-sessions-column')).toBeVisible();
    await expect(page.getByTestId('session-item').first()).toBeVisible();

    await pressSearchShortcut(page);
    const modal = page.getByTestId('global-search-modal');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('global-search-input')).toBeFocused();

    await page.getByTestId('global-search-input').fill('configuración');
    await expect(modal).toContainText('Conversaciones');
    await expect(modal).toContainText('Mensajes');
    await expect(modal.locator('mark').first()).toHaveText('configuración');

    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    await pressSearchShortcut(page);
    await page.getByTestId('global-search-input').fill('configuración');
    await expect(modal.locator('mark').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/chat\/s1$/);
  });
});

test.describe('inbox, schedules and global search (mobile 390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ context, page }) => {
    await setupPage(context, page);
  });

  test('for-you renders without horizontal scroll and resolves a question', async ({ page }) => {
    await page.goto('/for-you');
    await expect(page.getByRole('heading', { name: 'Para ti' })).toBeVisible();
    await expect(page.getByTestId('question-card-q1')).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByTestId('question-option-q1-opt-1').click();
    await page.getByTestId('question-answer-q1').click();
    await expect(page.getByTestId('question-card-q1')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test('schedules renders cards and inline form without horizontal scroll', async ({ page }) => {
    await page.goto('/schedules');
    await expect(page.getByRole('heading', { name: 'Programadas' })).toBeVisible();
    await expect(page.getByTestId('schedule-card-task-1')).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByTestId('new-schedule-button').click();
    await expect(page.getByTestId('schedule-form')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('home and global search modal render without horizontal scroll', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('home-sessions-column')).toBeVisible();
    await expect(page.getByTestId('session-item').first()).toBeVisible();
    await expectNoHorizontalScroll(page);

    await pressSearchShortcut(page);
    const modal = page.getByTestId('global-search-modal');
    await expect(modal).toBeVisible();
    await page.getByTestId('global-search-input').fill('configuración');
    await expect(modal.locator('mark').first()).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });
});
