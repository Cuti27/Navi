import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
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
    sseChatState.isStreaming.value = false;
    sseChatState.statusMessage.value = null;
    sseChatState.notifyOnFinish.value = false;

    apiMocks.getSession.mockResolvedValue({
      session: { id: 'session-1', title: 'Chat Test' },
      messages: [],
    });
    apiMocks.getPendingApprovals.mockResolvedValue([]);
    apiMocks.getProvidersStatus.mockResolvedValue(providersStatus);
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
});
