import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import type { ForYouApproval, ForYouQuestion, ForYouResponse, Session } from '~/lib/types';

const mockApi = vi.hoisted(() => ({
  getForYou: vi.fn(),
  submitApprovals: vi.fn(),
  answerQuestion: vi.fn(),
  dismissQuestion: vi.fn(),
  markSessionRead: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildApproval(overrides: Partial<ForYouApproval> = {}): ForYouApproval {
  return {
    id: 'a1',
    sessionId: 's1',
    toolCallId: 'tc1',
    toolName: 'run_shell',
    input: { command: 'ls -la' },
    description: 'Ejecutar un comando en el proyecto',
    status: 'pending',
    createdAt: '2026-07-13T10:00:00.000Z',
    sessionTitle: 'Sesión de despliegue',
    ...overrides,
  };
}

function buildQuestion(overrides: Partial<ForYouQuestion> = {}): ForYouQuestion {
  return {
    id: 'q1',
    sessionId: 's1',
    title: '¿Qué entorno usamos?',
    prompt: 'Elige una opción para continuar.',
    options: [
      { id: 'opt-1', label: 'Producción', description: 'Usa el entorno principal' },
      { id: 'opt-2', label: 'Pruebas' },
    ],
    recommendedOptionId: 'opt-1',
    allowFreeText: true,
    requiresTap: true,
    status: 'open',
    createdAt: '2026-07-13T10:00:00.000Z',
    sessionTitle: 'Sesión de despliegue',
    ...overrides,
  };
}

function buildUnread(overrides: Partial<Session> = {}): Session {
  return {
    id: 's3',
    title: 'Resumen terminado',
    contextSummary: null,
    createdAt: '2026-07-13T09:00:00.000Z',
    updatedAt: '2026-07-13T12:00:00.000Z',
    lastAssistantMessageAt: '2026-07-13T12:00:00.000Z',
    unread: true,
    ...overrides,
  };
}

function buildResponse(overrides: Partial<ForYouResponse> = {}): ForYouResponse {
  const approvals = overrides.approvals ?? [buildApproval()];
  const questions = overrides.questions ?? [buildQuestion()];
  const unreadSessions = overrides.unreadSessions ?? [buildUnread()];
  const counts = overrides.counts ?? {
    approvals: approvals.length,
    questions: questions.length,
    unreadSessions: unreadSessions.length,
    total: approvals.length + questions.length + unreadSessions.length,
  };
  return { approvals, questions, unreadSessions, counts };
}

function emptyResponse(): ForYouResponse {
  return {
    approvals: [],
    questions: [],
    unreadSessions: [],
    counts: { approvals: 0, questions: 0, unreadSessions: 0, total: 0 },
  };
}

describe('for-you page', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getForYou.mockResolvedValue(buildResponse());
    mockApi.submitApprovals.mockResolvedValue(
      new Response('event: done\ndata: {}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    mockApi.answerQuestion.mockResolvedValue({
      question: buildQuestion({ status: 'answered' }),
      formattedReply: 'Respuesta',
      continued: true,
    });
    mockApi.dismissQuestion.mockResolvedValue({ question: buildQuestion({ status: 'dismissed' }) });
    mockApi.markSessionRead.mockResolvedValue({
      sessionId: 's3',
      lastReadAt: '2026-07-13T12:05:00.000Z',
    });
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('renders the three sections, counters and approval details', async () => {
    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    expect(wrapper.text()).toContain('INBOX // FOR YOU');
    expect(wrapper.find('h1').text()).toContain('Para ti');
    expect(wrapper.find('[data-testid="for-you-back"]').attributes('href')).toBe('/');
    expect(wrapper.find('[data-testid="for-you-refresh"]').exists()).toBe(true);

    expect(wrapper.find('[data-testid="for-you-count-total"]').text()).toBe('3');
    expect(wrapper.find('[data-testid="for-you-count-total"]').classes()).toContain('tabular-nums');
    expect(wrapper.find('[data-testid="for-you-count-approvals"]').text()).toBe('1');
    expect(wrapper.find('[data-testid="for-you-count-questions"]').text()).toBe('1');
    expect(wrapper.find('[data-testid="for-you-count-unread"]').text()).toBe('1');

    expect(wrapper.find('[data-testid="for-you-approvals-section"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="for-you-questions-section"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="for-you-unread-section"]').exists()).toBe(true);

    const approval = wrapper.find('[data-testid="approval-card-a1"]');
    expect(approval.text()).toContain('Sesión de despliegue');
    expect(approval.text()).toContain('run_shell');
    expect(approval.text()).toContain('Ejecutar un comando en el proyecto');
    expect(approval.text()).toContain('"command": "ls -la"');
    expect(wrapper.find('[data-testid="approval-link-a1"]').attributes('href')).toBe('/chat/s1');

    const question = wrapper.find('[data-testid="question-card-q1"]');
    expect(question.text()).toContain('¿Qué entorno usamos?');
    expect(question.text()).toContain('Elige una opción para continuar.');
    expect(question.text()).toContain('RECOMENDADA');
    expect(
      wrapper.find('[data-testid="question-option-q1-opt-1"]').attributes('aria-pressed'),
    ).toBe('false');

    const unread = wrapper.find('[data-testid="unread-card-s3"]');
    expect(unread.text()).toContain('Resumen terminado');
    expect(unread.find('.tabular-nums').exists()).toBe(true);
    expect(wrapper.find('[data-testid="unread-open-s3"]').attributes('href')).toBe('/chat/s3');
  });

  it('approves and rejects inline, refreshes the inbox and shows inline errors', async () => {
    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    mockApi.getForYou.mockResolvedValue(
      buildResponse({ approvals: [], questions: [], unreadSessions: [] }),
    );

    await wrapper.find('[data-testid="approve-button-a1"]').trigger('click');
    await flushPromises();

    expect(mockApi.submitApprovals).toHaveBeenCalledWith({
      sessionId: 's1',
      responses: [{ approvalId: 'a1', approved: true }],
    });
    expect(mockApi.getForYou).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="approval-card-a1"]').exists()).toBe(false);

    mockApi.getForYou.mockResolvedValue(buildResponse({ questions: [], unreadSessions: [] }));
    mockApi.submitApprovals.mockClear();

    await wrapper.setProps({});
    await wrapper.find('[data-testid="for-you-refresh"]').trigger('click');
    await flushPromises();

    await wrapper.find('[data-testid="reject-button-a1"]').trigger('click');
    await flushPromises();

    expect(mockApi.submitApprovals).toHaveBeenCalledWith({
      sessionId: 's1',
      responses: [{ approvalId: 'a1', approved: false }],
    });

    mockApi.submitApprovals.mockRejectedValueOnce(new Error('fallo'));
    mockApi.getForYou.mockResolvedValue(buildResponse({ questions: [], unreadSessions: [] }));
    await wrapper.find('[data-testid="for-you-refresh"]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-testid="approve-button-a1"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="approval-error-a1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="approval-error-a1"]').text()).toContain(
      'No se pudo aprobar',
    );
  });

  it('enforces requiresTap before answering and sends the selected option with free text', async () => {
    mockApi.getForYou.mockResolvedValue(buildResponse({ approvals: [], unreadSessions: [] }));

    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    const answerButton = wrapper.find('[data-testid="question-answer-q1"]');
    expect(answerButton.attributes('disabled')).toBeDefined();

    const freeText = wrapper.find('[data-testid="question-freetext-q1"]');
    expect(freeText.exists()).toBe(true);
    await freeText.setValue('Quiero añadir contexto');
    expect(wrapper.find('[data-testid="question-answer-q1"]').attributes('disabled')).toBeDefined();

    await wrapper.find('[data-testid="question-option-q1-opt-1"]').trigger('click');
    expect(
      wrapper.find('[data-testid="question-option-q1-opt-1"]').attributes('aria-pressed'),
    ).toBe('true');
    expect(
      wrapper.find('[data-testid="question-answer-q1"]').attributes('disabled'),
    ).toBeUndefined();

    await wrapper.find('[data-testid="question-answer-q1"]').trigger('click');
    await flushPromises();

    expect(mockApi.answerQuestion).toHaveBeenCalledWith('q1', {
      selectedOptionId: 'opt-1',
      answerText: 'Quiero añadir contexto',
    });
    expect(wrapper.find('[data-testid="question-card-q1"]').exists()).toBe(false);
  });

  it('hides free text when !allowFreeText and only sends the selected option', async () => {
    mockApi.getForYou.mockResolvedValue(
      buildResponse({
        approvals: [],
        unreadSessions: [],
        questions: [
          buildQuestion({
            id: 'q2',
            allowFreeText: false,
            requiresTap: false,
            recommendedOptionId: null,
          }),
        ],
      }),
    );

    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="question-freetext-q2"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="question-answer-q2"]').attributes('disabled')).toBeDefined();

    await wrapper.find('[data-testid="question-option-q2-opt-2"]').trigger('click');
    await wrapper.find('[data-testid="question-answer-q2"]').trigger('click');
    await flushPromises();

    expect(mockApi.answerQuestion).toHaveBeenCalledWith('q2', { selectedOptionId: 'opt-2' });
  });

  it('dismisses a question and removes it from the list', async () => {
    mockApi.getForYou.mockResolvedValue(buildResponse({ approvals: [], unreadSessions: [] }));

    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    await wrapper.find('[data-testid="question-dismiss-q1"]').trigger('click');
    await flushPromises();

    expect(mockApi.dismissQuestion).toHaveBeenCalledWith('q1');
    expect(wrapper.find('[data-testid="question-card-q1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="for-you-count-questions"]').text()).toBe('0');
  });

  it('marks an unread session as read and updates the counters', async () => {
    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    await wrapper.find('[data-testid="mark-read-s3"]').trigger('click');
    await flushPromises();

    expect(mockApi.markSessionRead).toHaveBeenCalledWith('s3');
    expect(wrapper.find('[data-testid="unread-card-s3"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="for-you-count-unread"]').text()).toBe('0');
    expect(wrapper.find('[data-testid="for-you-count-total"]').text()).toBe('2');
  });

  it('renders a clean empty state when there is nothing pending', async () => {
    mockApi.getForYou.mockResolvedValue(emptyResponse());

    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="for-you-empty"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Todo al día');
    expect(wrapper.find('[data-testid="for-you-approvals-section"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="for-you-count-total"]').text()).toBe('0');
  });

  it('shows an error state and retries loading', async () => {
    mockApi.getForYou.mockRejectedValueOnce(new Error('network'));
    mockApi.getForYou.mockResolvedValue(emptyResponse());

    const { default: ForYouPage } = await import('../../pages/for-you.vue');
    const wrapper = await mountSuspended(ForYouPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="for-you-error"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('No se pudo cargar la bandeja');

    await wrapper.find('[data-testid="for-you-retry"]').trigger('click');
    await flushPromises();

    expect(mockApi.getForYou).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="for-you-empty"]').exists()).toBe(true);
  });
});
