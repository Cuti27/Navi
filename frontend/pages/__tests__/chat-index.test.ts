import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { useNuxtApp } from '#imports';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase: 'http://localhost:3000/api/v1' },
}));

const routeState = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
}));

mockNuxtImport('useRoute', () => () => routeState);

const mockApi = vi.hoisted(() => ({
  createSession: vi.fn(),
  ensurePrototypeSession: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

describe('chat index page', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let replaceSpy: ReturnType<typeof vi.spyOn>;
  let pushSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApi.createSession.mockReset();
    mockApi.ensurePrototypeSession.mockReset();
    routeState.query = {};
    mockApi.createSession.mockResolvedValue({
      id: 'session-1',
      title: 'Nueva conversación',
      contextSummary: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });
    const router = useNuxtApp().$router;
    replaceSpy = vi.spyOn(router, 'replace').mockResolvedValue(undefined);
    pushSpy = vi.spyOn(router, 'push').mockResolvedValue(undefined);
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('creates a session with a slug-based title and redirects with the draft', async () => {
    routeState.query = { slug: 'demo', draft: 'Revisa este prototipo' };

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    await mountSuspended(ChatIndexPage);
    await flushPromises();

    expect(mockApi.createSession).toHaveBeenCalledTimes(1);
    expect(mockApi.createSession).toHaveBeenCalledWith('Prototipo: demo');
    expect(replaceSpy).toHaveBeenCalledWith({
      path: '/chat/session-1',
      query: { draft: 'Revisa este prototipo' },
    });
  });

  it('reuses the canonical prototype session when ensurePrototypeSession succeeds', async () => {
    routeState.query = { slug: 'demo', draft: 'Revisa este prototipo' };
    mockApi.ensurePrototypeSession.mockResolvedValue({
      sessionId: 'session-demo',
      created: false,
    });

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    await mountSuspended(ChatIndexPage);
    await flushPromises();

    expect(mockApi.ensurePrototypeSession).toHaveBeenCalledWith('demo');
    expect(mockApi.createSession).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalledWith({
      path: '/chat/session-demo',
      query: { draft: 'Revisa este prototipo' },
    });
  });

  it('falls back to createSession when ensurePrototypeSession returns 404', async () => {
    routeState.query = { slug: 'demo', draft: 'Revisa este prototipo' };
    mockApi.ensurePrototypeSession.mockRejectedValue({ statusCode: 404 });

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    await mountSuspended(ChatIndexPage);
    await flushPromises();

    expect(mockApi.ensurePrototypeSession).toHaveBeenCalledWith('demo');
    expect(mockApi.createSession).toHaveBeenCalledWith('Prototipo: demo');
    expect(replaceSpy).toHaveBeenCalledWith({
      path: '/chat/session-1',
      query: { draft: 'Revisa este prototipo' },
    });
  });

  it('creates an untitled session and redirects without query when no slug or draft is provided', async () => {
    routeState.query = {};

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    await mountSuspended(ChatIndexPage);
    await flushPromises();

    expect(mockApi.createSession).toHaveBeenCalledWith(undefined);
    expect(replaceSpy).toHaveBeenCalledWith({
      path: '/chat/session-1',
      query: {},
    });
  });

  it('shows an error state and retries session creation on demand', async () => {
    mockApi.createSession.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      id: 'session-2',
      title: 'Nueva conversación',
      contextSummary: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    const wrapper = await mountSuspended(ChatIndexPage);
    await flushPromises();

    const error = wrapper.find('[data-testid="chat-index-error"]');
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain('No se pudo crear la conversación');
    expect(replaceSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/chat/session-1' }),
    );

    await wrapper.find('[data-testid="chat-index-retry"]').trigger('click');
    await flushPromises();

    expect(mockApi.createSession).toHaveBeenCalledTimes(2);
    expect(replaceSpy).toHaveBeenCalledWith({
      path: '/chat/session-2',
      query: {},
    });
  });

  it('navigates back home from the error state', async () => {
    mockApi.createSession.mockRejectedValue(new Error('network'));

    const { default: ChatIndexPage } = await import('../../pages/chat/index.vue');
    const wrapper = await mountSuspended(ChatIndexPage);
    await flushPromises();

    await wrapper.find('[data-testid="chat-index-back"]').trigger('click');
    expect(pushSpy).toHaveBeenCalledWith('/');
  });
});
