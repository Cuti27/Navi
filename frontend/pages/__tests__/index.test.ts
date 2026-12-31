import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { useAgentStore } from '~/stores/agent';
import type { ForYouResponse, Session } from '~/lib/types';
import { createSseResponse } from '../../test/factories';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase: 'http://localhost:3000/api/v1' },
}));

const mockPush = vi.fn();
vi.stubGlobal('useRouter', () => ({ push: mockPush }));

const mockApi = vi.hoisted(() => ({
  getSessions: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  openSessionsEvents: vi.fn(),
  getForYou: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    title: 'Conversación de prueba',
    contextSummary: null,
    createdAt: '2026-07-13T10:00:00.000Z',
    updatedAt: '2026-07-13T12:00:00.000Z',
    runState: 'idle',
    statusMessage: null,
    pendingApprovalsCount: 0,
    ...overrides,
  };
}

function buildForYou(total = 0): ForYouResponse {
  return {
    approvals: [],
    questions: [],
    unreadSessions: [],
    counts: { approvals: 0, questions: 0, unreadSessions: 0, total },
  };
}

describe('index page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApi.getSessions.mockResolvedValue([]);
    mockApi.createSession.mockResolvedValue({ id: 'new-id', title: 'New Chat' });
    mockApi.deleteSession.mockResolvedValue(undefined);
    mockApi.openSessionsEvents.mockResolvedValue(undefined);
    mockApi.getForYou.mockResolvedValue(buildForYou(0));
  });

  it('renders Navi and sessions columns with responsive classes', async () => {
    const agent = useAgentStore();
    agent.state = 'idle';

    const { default: IndexPage } = await import('../../pages/index.vue');

    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    const naviColumn = wrapper.find('[data-testid="home-navi-column"]');
    const sessionsColumn = wrapper.find('[data-testid="home-sessions-column"]');

    expect(naviColumn.exists()).toBe(true);
    expect(sessionsColumn.exists()).toBe(true);

    expect(naviColumn.classes()).toContain('md:w-1/2');
    expect(naviColumn.classes()).toContain('md:max-w-[520px]');
    expect(sessionsColumn.classes()).toContain('md:h-full');

    expect(wrapper.find('h1').text()).toContain('Conversaciones');
  });

  it('renders the /status link in the header', async () => {
    const { default: IndexPage } = await import('../../pages/index.vue');

    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    const link = wrapper.find('a[href="/status"]');
    expect(link.exists()).toBe(true);
    expect(link.attributes('aria-label')).toBe('Estado');
    expect(link.text()).toContain('Estado');
  });

  it('updates sessions live from an SSE snapshot', async () => {
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    mockApi.openSessionsEvents.mockResolvedValue(
      createSseResponse([
        {
          event: 'snapshot',
          data: JSON.stringify([
            {
              sessionId: 's1',
              runState: 'thinking',
              statusMessage: 'Leyendo archivos del proyecto',
              pendingApprovalsCount: 0,
            },
          ]),
        },
      ]),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    expect(mockApi.openSessionsEvents).toHaveBeenCalledWith(expect.any(AbortSignal));
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('TRABAJANDO');
      expect(wrapper.text()).toContain('Leyendo archivos del proyecto');
    });
  });

  it('updates sessions live from session-status events including keepalive comments', async () => {
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    mockApi.openSessionsEvents.mockResolvedValue(
      new Response(
        new TextEncoder().encode(
          [
            ': keepalive',
            '',
            'event: session-status',
            `data: ${JSON.stringify({
              sessionId: 's1',
              runState: 'error',
              statusMessage: null,
              pendingApprovalsCount: 0,
            })}`,
            '',
            '',
          ].join('\n'),
        ),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('ERROR');
    });
  });

  it('ignores non-SSE responses and failures silently', async () => {
    const session = buildSession();
    mockApi.getSessions.mockResolvedValue([session]);
    mockApi.openSessionsEvents.mockResolvedValue(
      new Response(JSON.stringify({ error: 'not a stream' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    expect(wrapper.text()).toContain('Conversación de prueba');
    expect(wrapper.text()).not.toContain('Error');

    wrapper.unmount();
  });

  it('aborts the SSE request on unmount', async () => {
    let receivedSignal: AbortSignal | undefined;
    // Keep the stream open until the page unmounts.
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(': keepalive\n\n'));
      },
    });
    mockApi.openSessionsEvents.mockImplementation((signal: AbortSignal) => {
      receivedSignal = signal;
      return Promise.resolve(
        new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
      );
    });

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    expect(receivedSignal).toBeDefined();
    expect(receivedSignal?.aborted).toBe(false);
    wrapper.unmount();
    expect(receivedSignal?.aborted).toBe(true);
  });

  it('renders the desktop Navi deck with quick actions, labels and session counter', async () => {
    mockApi.getSessions.mockResolvedValue([
      buildSession(),
      buildSession({ id: 's2', title: 'Segunda conversación' }),
    ]);
    mockApi.getForYou.mockResolvedValue(buildForYou(3));

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    expect(wrapper.text()).toContain('NAVI // COMMAND');
    expect(wrapper.text()).toContain('WORKSPACE // SESSIONS');
    expect(wrapper.text()).toContain('2 sesiones');

    const deck = wrapper.find('[data-testid="home-navi-deck"]');
    expect(deck.exists()).toBe(true);

    const newSession = wrapper.find('[data-testid="desktop-new-session"]');
    expect(newSession.exists()).toBe(true);
    await newSession.trigger('click');
    await flushPromises();
    expect(mockApi.createSession).toHaveBeenCalledTimes(1);

    const searchButton = wrapper.find('[data-testid="desktop-search-button"]');
    expect(searchButton.exists()).toBe(true);
    expect(searchButton.text()).toContain('Buscar');
    expect(searchButton.text()).toContain('⌘K');
    await searchButton.trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(true);

    const forYouLink = wrapper.find('[data-testid="desktop-for-you-link"]');
    expect(forYouLink.attributes('href')).toBe('/for-you');
    expect(forYouLink.text()).toContain('Para ti');
    expect(forYouLink.text()).toContain('3');

    const schedulesLink = wrapper.find('[data-testid="desktop-schedules-link"]');
    expect(schedulesLink.attributes('href')).toBe('/schedules');
    expect(schedulesLink.text()).toContain('Programadas');

    const prototypesLink = wrapper.find('[data-testid="desktop-prototypes-link"]');
    expect(prototypesLink.attributes('href')).toBe('/prototypes');
    expect(prototypesLink.text()).toContain('Prototipos');

    const statusLink = wrapper.find('[data-testid="desktop-status-link"]');
    expect(statusLink.attributes('href')).toBe('/status');
    expect(statusLink.attributes('aria-label')).toBe('Estado');
    expect(statusLink.text()).toContain('Estado');
    expect(statusLink.text()).toContain('TELEMETRY');

    wrapper.unmount();
  });

  it('renders search, for-you with badge and schedules links in the header', async () => {
    mockApi.getForYou.mockResolvedValue(buildForYou(4));

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    const searchButton = wrapper.find('[data-testid="open-search-button"]');
    expect(searchButton.exists()).toBe(true);
    expect(searchButton.attributes('aria-label')).toBe('Buscar');

    const forYouLink = wrapper.find('[data-testid="for-you-link"]');
    expect(forYouLink.exists()).toBe(true);
    expect(forYouLink.attributes('href')).toBe('/for-you');
    expect(wrapper.find('[data-testid="for-you-badge"]').text()).toBe('4');

    const schedulesLink = wrapper.find('[data-testid="schedules-link"]');
    expect(schedulesLink.exists()).toBe(true);
    expect(schedulesLink.attributes('href')).toBe('/schedules');

    expect(wrapper.find('a[href="/prototypes"]').exists()).toBe(true);
    expect(wrapper.find('a[href="/status"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Nueva');
  });

  it('shows the attention banner only when there are pending items', async () => {
    mockApi.getForYou.mockResolvedValue(buildForYou(2));

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    const banner = wrapper.find('[data-testid="attention-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.attributes('href')).toBe('/for-you');
    expect(banner.text()).toContain('Requiere atención');
    wrapper.unmount();

    mockApi.getForYou.mockResolvedValue(buildForYou(0));
    const emptyWrapper = await mountSuspended(IndexPage);
    await flushPromises();
    expect(emptyWrapper.find('[data-testid="attention-banner"]').exists()).toBe(false);
  });

  it('opens the global search modal from the button and with Cmd/Ctrl+K', async () => {
    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(false);

    await wrapper.find('[data-testid="open-search-button"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(true);

    await wrapper.find('[data-testid="global-search-close"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(false);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await nextTick();
    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(true);

    await wrapper.find('[data-testid="global-search-close"]').trigger('click');
    await nextTick();

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await nextTick();
    expect(wrapper.find('[data-testid="global-search-modal"]').exists()).toBe(true);

    wrapper.unmount();
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await nextTick();
    expect(document.querySelector('[data-testid="global-search-modal"]')).toBeNull();
  });

  it('applies unread and openQuestionsCount from SSE snapshot updates', async () => {
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    mockApi.openSessionsEvents.mockResolvedValue(
      createSseResponse([
        {
          event: 'snapshot',
          data: JSON.stringify([
            {
              sessionId: 's1',
              unread: true,
              openQuestionsCount: 2,
            },
          ]),
        },
      ]),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="session-unread-badge"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="session-question-badge"]').exists()).toBe(true);
    });
  });

  it('applies unread and openQuestionsCount from SSE session-status updates', async () => {
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    mockApi.openSessionsEvents.mockResolvedValue(
      createSseResponse([
        {
          event: 'session-status',
          data: JSON.stringify({
            sessionId: 's1',
            runState: 'idle',
            unread: true,
            openQuestionsCount: 1,
          }),
        },
      ]),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="session-unread-badge"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="session-question-badge"]').exists()).toBe(true);
    });
    wrapper.unmount();
  });

  it('reconciles snapshots resetting absent sessions to idle and syncing agent state', async () => {
    mockApi.getSessions.mockResolvedValue([
      buildSession({ id: 's1', title: 'Sesión viva', runState: 'thinking' }),
      buildSession({ id: 's2', title: 'Sesión ausente', runState: 'tool-calling' }),
    ]);
    mockApi.openSessionsEvents.mockResolvedValue(
      createSseResponse([
        {
          event: 'snapshot',
          data: JSON.stringify([{ sessionId: 's1', runState: 'idle', statusMessage: null }]),
        },
      ]),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    const agent = useAgentStore();
    await vi.waitFor(() => {
      expect(agent.state).toBe('idle');
    });
    expect(wrapper.text()).not.toContain('TRABAJANDO');
    wrapper.unmount();
  });

  it('updates agent state from session-status events and returns to idle', async () => {
    mockApi.getSessions.mockResolvedValue([buildSession()]);
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
    });
    mockApi.openSessionsEvents.mockResolvedValue(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
    );

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();
    const agent = useAgentStore();

    const encoder = new TextEncoder();
    const pushStatus = (runState: string) => {
      streamController.enqueue(
        encoder.encode(
          `event: session-status\ndata: ${JSON.stringify({
            sessionId: 's1',
            runState,
            statusMessage: null,
          })}\n\n`,
        ),
      );
    };

    pushStatus('thinking');
    await vi.waitFor(() => {
      expect(agent.state).toBe('thinking');
    });

    pushStatus('tool-calling');
    await vi.waitFor(() => {
      expect(agent.state).toBe('tool-calling');
    });

    pushStatus('idle');
    await vi.waitFor(() => {
      expect(agent.state).toBe('idle');
    });

    wrapper.unmount();
  });

  it('shows an inline error when deleting a session fails and reloads after success', async () => {
    const session = buildSession();
    mockApi.getSessions.mockResolvedValue([session]);
    mockApi.deleteSession.mockRejectedValueOnce(new Error('network'));
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { default: IndexPage } = await import('../../pages/index.vue');
    const wrapper = await mountSuspended(IndexPage);
    await flushPromises();

    await wrapper.find('[data-testid="session-delete-button"]').trigger('click');
    await flushPromises();

    const banner = wrapper.find('[data-testid="delete-session-error"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('No se pudo eliminar la conversación');
    expect(mockApi.deleteSession).toHaveBeenCalledWith('s1');
    expect(mockApi.getSessions).toHaveBeenCalledTimes(1);

    mockApi.deleteSession.mockResolvedValueOnce(undefined);
    await wrapper.find('[data-testid="session-delete-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.deleteSession).toHaveBeenCalledTimes(2);
    expect(mockApi.getSessions).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="delete-session-error"]').exists()).toBe(false);

    consoleErrorSpy.mockRestore();
    wrapper.unmount();
  });
});
