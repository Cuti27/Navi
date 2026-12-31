import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import { useNuxtApp } from '#imports';
import { useAgentStore } from '~/stores/agent';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase: 'http://localhost:3000/api/v1' },
}));

const routeState = vi.hoisted(() => ({
  params: { id: 'session-1' },
  query: {} as Record<string, unknown>,
}));

mockNuxtImport('useRoute', () => () => routeState);

const apiMocks = {
  getSession: vi.fn(),
  getPendingApprovals: vi.fn(),
  getProvidersStatus: vi.fn(),
  getSkills: vi.fn(),
  markSessionRead: vi.fn(),
  getSessionArtifacts: vi.fn(),
  updateSession: vi.fn(),
  downloadPrototypeZip: vi.fn(),
  rewindSession: vi.fn(),
};

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => apiMocks,
}));

const sseChatState = {
  messages: ref([]),
  isStreaming: ref(false),
  error: ref(''),
  statusMessage: ref<string | null>(null),
  pendingApprovals: ref([]),
  notifyOnFinish: ref(false),
  queuedMessages: ref([]),
  openQuestions: ref([]),
  tokenUsage: ref<{
    inputTokens: number;
    outputTokens: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    modelId: string;
  } | null>(null),
  sendMessage: vi.fn(),
  submitApproval: vi.fn(),
  loadHistory: vi.fn(),
  loadPendingApprovals: vi.fn(),
  resetMessages: vi.fn(),
  detach: vi.fn(),
  cancel: vi.fn(),
  stopGeneration: vi.fn(),
  toggleNotifyOnFinish: vi.fn(),
  attachToActiveRun: vi.fn(),
  loadOpenQuestions: vi.fn(),
  answerOpenQuestion: vi.fn(),
  dismissOpenQuestion: vi.fn(),
  enqueueMessage: vi.fn(),
  redirectRun: vi.fn(),
  removeQueuedMessage: vi.fn(),
  clearQueue: vi.fn(),
};

vi.mock('../../composables/useSseChat', () => ({
  useSseChat: () => sseChatState,
}));

const providersStatus = {
  assistant: { provider: 'openai', model: 'gpt', baseUrl: null },
  coder: { provider: 'openai', model: 'gpt', baseUrl: null, inherited: true },
  fallback: null,
  supportedProviders: ['openai'],
  stt: { provider: 'local', enabled: true, model: null, acceptsRawAudio: false },
  ntfy: { enabled: false, url: null, topic: null },
};

async function mountChat(route = '/chat/session-1') {
  const { default: ChatPage } = await import('../../pages/chat/[id].vue');
  const wrapper = await mountSuspended(ChatPage, { route });
  await flushPromises();
  return wrapper;
}

describe('chat page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    routeState.params = { id: 'session-1' };
    routeState.query = {};
    sseChatState.messages.value = [];
    sseChatState.isStreaming.value = false;
    sseChatState.statusMessage.value = null;
    sseChatState.notifyOnFinish.value = false;
    sseChatState.queuedMessages.value = [];
    sseChatState.openQuestions.value = [];
    sseChatState.tokenUsage.value = null;
    sseChatState.loadOpenQuestions.mockResolvedValue(undefined);
    sseChatState.answerOpenQuestion.mockResolvedValue(undefined);
    sseChatState.dismissOpenQuestion.mockResolvedValue(undefined);
    sseChatState.enqueueMessage.mockResolvedValue(undefined);
    sseChatState.redirectRun.mockResolvedValue(undefined);
    sseChatState.removeQueuedMessage.mockResolvedValue(undefined);
    sseChatState.clearQueue.mockResolvedValue(undefined);

    apiMocks.getSession.mockResolvedValue({
      session: { id: 'session-1', title: 'Chat Test' },
      messages: [],
    });
    apiMocks.getPendingApprovals.mockResolvedValue([]);
    apiMocks.getProvidersStatus.mockResolvedValue(providersStatus);
    apiMocks.getSkills.mockResolvedValue({ skills: [], count: 0 });
    apiMocks.markSessionRead.mockResolvedValue({
      sessionId: 'session-1',
      lastReadAt: '2026-01-01T10:00:00.000Z',
    });
    apiMocks.getSessionArtifacts.mockResolvedValue({
      sessionId: 'session-1',
      files: [],
      prototypes: [],
    });
    apiMocks.updateSession.mockImplementation(
      async (id: string, data: { title?: string; modelOverride?: string | null }) => ({
        id,
        title: 'Chat Test',
        contextSummary: null,
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        ...data,
      }),
    );
    apiMocks.rewindSession.mockResolvedValue({
      session: { id: 'session-2', title: 'Rama' },
      draftText: 'Borrador',
      copiedCount: 1,
      parentSessionId: 'session-1',
      branchedFromMessageId: 'm1',
    });
    apiMocks.downloadPrototypeZip.mockResolvedValue(new Blob(['zip'], { type: 'application/zip' }));
  });

  it('shows the live status bar while streaming with a status message', async () => {
    const agent = useAgentStore();
    agent.state = 'thinking';
    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = 'Escribiendo archivos del prototipo...';

    const wrapper = await mountChat();

    const statusBar = wrapper.find('[data-testid="chat-status-bar"]');
    expect(statusBar.exists()).toBe(true);
    expect(statusBar.attributes('role')).toBe('status');
    expect(statusBar.attributes('aria-live')).toBe('polite');
    expect(statusBar.text()).toContain('Escribiendo archivos del prototipo...');
  });

  it('hides the status bar when not streaming or status message is null', async () => {
    sseChatState.isStreaming.value = false;
    sseChatState.statusMessage.value = 'Pensando...';

    const wrapper = await mountChat();
    expect(wrapper.find('[data-testid="chat-status-bar"]').exists()).toBe(false);

    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = null;
    await flushPromises();
    expect(wrapper.find('[data-testid="chat-status-bar"]').exists()).toBe(false);
  });

  it('renders large Navi column on desktop and hides mobile Navi strip', async () => {
    const agent = useAgentStore();
    agent.state = 'idle';

    const wrapper = await mountChat();

    const naviColumn = wrapper.find('[data-testid="chat-navi-column"]');
    const mobileNavi = wrapper.find('[data-testid="chat-mobile-navi"]');
    const contentColumn = wrapper.find('[data-testid="chat-content-column"]');

    expect(naviColumn.exists()).toBe(true);
    expect(contentColumn.exists()).toBe(true);

    expect(naviColumn.classes()).toContain('md:w-1/2');
    expect(naviColumn.classes()).toContain('md:max-w-[520px]');
    expect(mobileNavi.classes()).toContain('md:hidden');

    expect(wrapper.find('h1').text()).toBe('Chat Test');
  });

  it('prefills the composer with the draft query parameter', async () => {
    routeState.query = { draft: 'Borrador desde prototipos' };
    const wrapper = await mountChat();

    const textarea = wrapper.find('textarea').element as HTMLTextAreaElement;
    expect(textarea.value).toBe('Borrador desde prototipos');
  });

  it('does not overwrite existing input text with the draft', async () => {
    routeState.query = { draft: 'Borrador' };
    const wrapper = await mountChat();
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Texto actual');
    await flushPromises();

    expect((textarea.element as HTMLTextAreaElement).value).toBe('Texto actual');
  });

  it('reattaches to an active run returned by getSession', async () => {
    const activeRun = {
      runId: 'run-1',
      sessionId: 'session-1',
      state: 'thinking',
      statusMessage: 'Pensando...',
      startedAt: new Date().toISOString(),
      notifyOnFinish: false,
      accumulatedText: '',
      toolResults: [],
      files: [],
      pendingApprovals: [],
    };
    apiMocks.getSession.mockResolvedValue({
      session: { id: 'session-1', title: 'Chat Test' },
      messages: [],
      activeRun,
    });

    await mountChat();

    expect(sseChatState.attachToActiveRun).toHaveBeenCalledWith('session-1', activeRun);
  });

  it('does not attach when there is no active run', async () => {
    await mountChat();

    expect(sseChatState.attachToActiveRun).not.toHaveBeenCalled();
  });

  it('resets agent state to idle when opening a session without active run or pending approvals', async () => {
    let resolveSession!: (value: unknown) => void;
    apiMocks.getSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );

    const wrapper = await mountChat();
    const agent = useAgentStore();
    agent.setState('thinking');

    resolveSession({
      session: { id: 'session-1', title: 'Chat Test' },
      messages: [],
    });
    await flushPromises();

    expect(agent.state).toBe('idle');
    wrapper.unmount();
  });

  it('detaches without cancelling on unmount', async () => {
    const wrapper = await mountChat();
    wrapper.unmount();

    expect(sseChatState.detach).toHaveBeenCalledTimes(1);
    expect(sseChatState.stopGeneration).not.toHaveBeenCalled();
  });

  it('passes provider flags and session id to ChatInput and stops generation', async () => {
    apiMocks.getProvidersStatus.mockResolvedValue({
      ...providersStatus,
      stt: { provider: 'groq', enabled: true, model: 'whisper', acceptsRawAudio: true },
      ntfy: { enabled: true, url: 'https://ntfy.example', topic: 'navi' },
    });
    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = 'Pensando...';

    const wrapper = await mountChat();

    const stopButton = wrapper.find('[data-testid="stop-button"]');
    expect(stopButton.exists()).toBe(true);
    await stopButton.trigger('click');
    expect(sseChatState.stopGeneration).toHaveBeenCalledWith('session-1');
  });

  it('shows the ntfy toggle when enabled and toggles notify on finish', async () => {
    apiMocks.getProvidersStatus.mockResolvedValue({
      ...providersStatus,
      ntfy: { enabled: true, url: 'https://ntfy.example', topic: 'navi' },
    });
    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = 'Pensando...';
    sseChatState.toggleNotifyOnFinish.mockResolvedValue(undefined);

    const wrapper = await mountChat();

    const toggle = wrapper.find('[data-testid="notify-on-finish-toggle"]');
    expect(toggle.exists()).toBe(true);
    expect(toggle.text()).toContain('Avísame');

    await toggle.trigger('click');
    await flushPromises();
    expect(sseChatState.toggleNotifyOnFinish).toHaveBeenCalledWith('session-1');

    sseChatState.notifyOnFinish.value = true;
    await flushPromises();
    expect(wrapper.find('[data-testid="notify-on-finish-toggle"]').text()).toContain(
      'Aviso activo',
    );
  });

  it('hides the ntfy toggle when ntfy is disabled', async () => {
    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = 'Pensando...';

    const wrapper = await mountChat();

    expect(wrapper.find('[data-testid="notify-on-finish-toggle"]').exists()).toBe(false);
  });

  it('keeps loading the session when providers status fails', async () => {
    apiMocks.getProvidersStatus.mockRejectedValue(new Error('status unavailable'));

    const wrapper = await mountChat();

    expect(wrapper.find('h1').text()).toBe('Chat Test');
  });

  it('loads skills, open questions and marks the session as read on open', async () => {
    apiMocks.getSkills.mockResolvedValue({
      skills: [
        {
          slug: 'review',
          name: 'Revisar código',
          description: 'Revisa cambios',
          command: 'review',
          tags: [],
        },
      ],
      count: 1,
    });

    const wrapper = await mountChat();

    expect(apiMocks.getSkills).toHaveBeenCalledTimes(1);
    expect(sseChatState.loadOpenQuestions).toHaveBeenCalledWith('session-1');
    expect(apiMocks.markSessionRead).toHaveBeenCalledWith('session-1');

    const textarea = wrapper.find('textarea');
    await textarea.setValue('/rev');
    expect(wrapper.find('[data-testid="slash-menu"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="slash-menu"]').text()).toContain('/review');
  });

  it('marks the session as read when streaming transitions from true to false', async () => {
    await mountChat();
    apiMocks.markSessionRead.mockClear();

    sseChatState.isStreaming.value = true;
    await flushPromises();
    expect(apiMocks.markSessionRead).not.toHaveBeenCalled();

    sseChatState.isStreaming.value = false;
    await flushPromises();
    expect(apiMocks.markSessionRead).toHaveBeenCalledWith('session-1');
  });

  it('shows the branch badge when the session is a branch', async () => {
    apiMocks.getSession.mockResolvedValue({
      session: {
        id: 'session-1',
        title: 'Chat Test',
        branchParentSessionId: 'session-parent',
      },
      messages: [],
    });

    const wrapper = await mountChat();

    const badge = wrapper.find('[data-testid="branch-badge"]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toContain('Rama');
    expect(badge.attributes('href')).toBe('/chat/session-parent');
  });

  it('renders model selector options and updates the session model override', async () => {
    apiMocks.getProvidersStatus.mockResolvedValue({
      ...providersStatus,
      selectableModels: [
        { id: 'alt-model', provider: 'openai', model: 'alt', label: 'Modelo Alterno' },
      ],
    });
    apiMocks.getSession.mockResolvedValue({
      session: { id: 'session-1', title: 'Chat Test', modelOverride: null },
      messages: [],
    });

    const wrapper = await mountChat();
    const selector = wrapper.find('[data-testid="model-selector"]');
    expect(selector.exists()).toBe(true);
    expect(selector.text()).toContain('Por defecto');
    expect(selector.text()).toContain('Modelo Alterno');

    await selector.setValue('alt-model');
    await flushPromises();
    expect(apiMocks.updateSession).toHaveBeenCalledWith('session-1', {
      modelOverride: 'alt-model',
    });

    await selector.setValue('');
    await flushPromises();
    expect(apiMocks.updateSession).toHaveBeenLastCalledWith('session-1', {
      modelOverride: null,
    });
  });

  it('renders the token pill from session totals and updates with tokenUsage', async () => {
    apiMocks.getSession.mockResolvedValue({
      session: {
        id: 'session-1',
        title: 'Chat Test',
        totalInputTokens: 100,
        totalOutputTokens: 50,
      },
      messages: [],
    });

    const wrapper = await mountChat();
    const pill = wrapper.find('[data-testid="token-pill"]');
    expect(pill.exists()).toBe(true);
    expect(pill.classes()).toContain('tabular-nums');
    expect(pill.text()).toContain('150');

    sseChatState.tokenUsage.value = {
      inputTokens: 20,
      outputTokens: 30,
      totalInputTokens: 120,
      totalOutputTokens: 80,
      modelId: 'gpt',
    };
    await flushPromises();
    expect(wrapper.find('[data-testid="token-pill"]').text()).toContain('200');
  });

  it('renders the desktop Navi deck, Precision CAD labels and opens artifacts from the deck', async () => {
    const wrapper = await mountChat();

    expect(wrapper.text()).toContain('NAVI // SESSION');
    expect(wrapper.text()).toContain('CHAT // CONVERSATION');

    const deck = wrapper.find('[data-testid="chat-navi-deck"]');
    expect(deck.exists()).toBe(true);
    expect(deck.text()).toContain('Por defecto');
    expect(deck.text()).toContain('0 tokens');

    expect(deck.find('a[href="/"]').exists()).toBe(true);
    expect(deck.find('a[href="/for-you"]').exists()).toBe(true);
    expect(deck.find('a[href="/prototypes"]').exists()).toBe(true);
    expect(deck.find('a[href="/schedules"]').exists()).toBe(true);
    expect(deck.find('a[href="/status"]').exists()).toBe(true);

    const artifactsButton = wrapper.find('[data-testid="desktop-artifacts-button"]');
    expect(artifactsButton.exists()).toBe(true);
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(false);

    await artifactsButton.trigger('click');
    await flushPromises();

    expect(apiMocks.getSessionArtifacts).toHaveBeenCalledWith('session-1');
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('opens the artifacts drawer and loads session artifacts', async () => {
    apiMocks.getSessionArtifacts.mockResolvedValue({
      sessionId: 'session-1',
      files: [
        {
          id: 'file-1',
          sessionId: 'session-1',
          mediaType: 'image/png',
          fileName: 'captura.png',
          size: 1024,
          createdAt: '2026-01-01T10:00:00.000Z',
          url: '/api/v1/files/file-1',
        },
      ],
      prototypes: [
        {
          slug: 'panel-sensores',
          title: 'Panel de sensores',
          description: 'Demo',
          entryFile: 'index.html',
          fileCount: 2,
          protected: false,
          previewUrl: 'https://preview.example/p/panel-sensores/token/',
          previewExpiresAt: '2026-01-02T10:00:00.000Z',
          createdAt: '2026-01-01T10:00:00.000Z',
          updatedAt: '2026-01-01T10:00:00.000Z',
        },
      ],
    });

    const wrapper = await mountChat();
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(false);

    await wrapper.find('[data-testid="artifacts-button"]').trigger('click');
    await flushPromises();

    expect(apiMocks.getSessionArtifacts).toHaveBeenCalledWith('session-1');
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Panel de sensores');
    expect(wrapper.text()).toContain('captura.png');

    await wrapper.find('[data-testid="artifacts-close-button"]').trigger('click');
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(false);
  });

  it('shows the queue bar and removes or clears queued messages', async () => {
    sseChatState.queuedMessages.value = [
      { id: 'q1', message: 'Primer pendiente', attachmentIds: [], enqueuedAt: '' },
      { id: 'q2', message: 'Segundo pendiente', attachmentIds: [], enqueuedAt: '' },
    ] as never;

    const wrapper = await mountChat();
    const queueBar = wrapper.find('[data-testid="queue-bar"]');
    expect(queueBar.exists()).toBe(true);
    expect(queueBar.text()).toContain('Primer pendiente');
    expect(queueBar.text()).toContain('Segundo pendiente');

    await wrapper.findAll('[data-testid="remove-queued-button"]')[0].trigger('click');
    await flushPromises();
    expect(sseChatState.removeQueuedMessage).toHaveBeenCalledWith('session-1', 'q1');

    await wrapper.find('[data-testid="clear-queue-button"]').trigger('click');
    await flushPromises();
    expect(sseChatState.clearQueue).toHaveBeenCalledWith('session-1');
  });

  it('hides the queue bar when there are no queued messages', async () => {
    const wrapper = await mountChat();
    expect(wrapper.find('[data-testid="queue-bar"]').exists()).toBe(false);
  });

  it('renders inline QuestionCard and answers or dismisses questions', async () => {
    sseChatState.openQuestions.value = [
      {
        id: 'question-1',
        sessionId: 'session-1',
        title: '¿Qué estilo prefieres?',
        prompt: 'Elige una opción',
        options: [
          { id: 'opt-a', label: 'Minimalista' },
          { id: 'opt-b', label: 'Detallado' },
        ],
        recommendedOptionId: 'opt-a',
        allowFreeText: true,
        requiresTap: false,
        status: 'open',
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ] as never;

    const wrapper = await mountChat();
    const card = wrapper.find('[data-testid="question-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain('¿Qué estilo prefieres?');

    await wrapper.findAll('[data-testid="question-option"]')[0].trigger('click');
    await wrapper.find('[data-testid="question-answer-button"]').trigger('click');
    await flushPromises();
    expect(sseChatState.answerOpenQuestion).toHaveBeenCalledWith('question-1', {
      selectedOptionId: 'opt-a',
    });

    await wrapper.find('[data-testid="question-dismiss-button"]').trigger('click');
    await flushPromises();
    expect(sseChatState.dismissOpenQuestion).toHaveBeenCalledWith('question-1');
  });

  it('queues and redirects messages from the mid-run composer', async () => {
    sseChatState.isStreaming.value = true;
    sseChatState.statusMessage.value = 'Pensando...';

    const wrapper = await mountChat();
    const textarea = wrapper.find('textarea');
    expect(wrapper.find('[data-testid="queue-button"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="redirect-button"]').exists()).toBe(true);

    await textarea.setValue('Siguiente paso');
    await wrapper.find('[data-testid="queue-button"]').trigger('click');
    await flushPromises();
    expect(sseChatState.enqueueMessage).toHaveBeenCalledWith('session-1', 'Siguiente paso', []);
    expect((textarea.element as HTMLTextAreaElement).value).toBe('');

    await textarea.setValue('Cambiar rumbo');
    await wrapper.find('[data-testid="redirect-button"]').trigger('click');
    await flushPromises();
    expect(sseChatState.redirectRun).toHaveBeenCalledWith('session-1', 'Cambiar rumbo', []);
    expect((textarea.element as HTMLTextAreaElement).value).toBe('');
  });

  it('rewinds a user message and navigates to the branched session with draft', async () => {
    sseChatState.messages.value = [{ id: 'm1', role: 'user', content: 'Hola' }] as never;
    apiMocks.rewindSession.mockResolvedValue({
      session: { id: 'session-2', title: 'Rama' },
      draftText: 'Hola borrador',
      copiedCount: 1,
      parentSessionId: 'session-1',
      branchedFromMessageId: 'm1',
    });

    const wrapper = await mountChat();
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    await wrapper.find('[data-testid="rewind-button"]').trigger('click');
    await flushPromises();

    expect(apiMocks.rewindSession).toHaveBeenCalledWith('session-1', { messageId: 'm1' });
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/chat/session-2',
      query: { draft: 'Hola borrador' },
    });
    pushSpy.mockRestore();
  });

  it('rewinds without draft query when draftText is empty', async () => {
    sseChatState.messages.value = [{ id: 'm1', role: 'user', content: 'Hola' }] as never;
    apiMocks.rewindSession.mockResolvedValue({
      session: { id: 'session-2', title: 'Rama' },
      draftText: '',
      copiedCount: 0,
      parentSessionId: 'session-1',
      branchedFromMessageId: 'm1',
    });

    const wrapper = await mountChat();
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    await wrapper.find('[data-testid="rewind-button"]').trigger('click');
    await flushPromises();

    expect(pushSpy).toHaveBeenCalledWith({ path: '/chat/session-2', query: {} });
    pushSpy.mockRestore();
  });
});
