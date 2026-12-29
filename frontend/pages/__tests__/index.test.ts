import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { useAgentStore } from '~/stores/agent';
import type { Session } from '~/lib/types';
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

describe('index page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApi.getSessions.mockResolvedValue([]);
    mockApi.createSession.mockResolvedValue({ id: 'new-id', title: 'New Chat' });
    mockApi.deleteSession.mockResolvedValue(undefined);
    mockApi.openSessionsEvents.mockResolvedValue(undefined);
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
});
