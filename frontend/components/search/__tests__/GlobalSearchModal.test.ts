import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import GlobalSearchModal from '../GlobalSearchModal.vue';
import type { GlobalSearchResult } from '~/lib/types';

const mockApi = vi.hoisted(() => ({
  searchGlobal: vi.fn(),
}));

vi.mock('../../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildResult(overrides: Partial<GlobalSearchResult> = {}): GlobalSearchResult {
  return {
    query: 'configuración',
    sessions: [],
    messages: [],
    ...overrides,
  };
}

async function waitForDebounce() {
  await new Promise((resolve) => setTimeout(resolve, 230));
  await flushPromises();
}

describe('GlobalSearchModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.searchGlobal.mockResolvedValue(buildResult());
  });

  it('shows the initial state and waits for the debounce before searching', async () => {
    mockApi.searchGlobal.mockResolvedValue(
      buildResult({
        sessions: [
          {
            sessionId: 's1',
            title: 'Sesión de configuración',
            excerpt: '...«configuración»...',
            score: 1,
            updatedAt: '2026-07-13T12:00:00.000Z',
          },
        ],
      }),
    );

    const wrapper = await mountSuspended(GlobalSearchModal, {
      props: { open: true },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="search-initial"]').exists()).toBe(true);

    vi.useFakeTimers();
    try {
      const input = wrapper.find('[data-testid="global-search-input"]');
      await input.setValue('configuración');
      await vi.advanceTimersByTimeAsync(199);
      expect(mockApi.searchGlobal).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await flushPromises();
      expect(mockApi.searchGlobal).toHaveBeenCalledWith('configuración');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders grouped results and highlights «...» segments safely', async () => {
    mockApi.searchGlobal.mockResolvedValue(
      buildResult({
        sessions: [
          {
            sessionId: 's1',
            title: 'Sesión de configuración',
            excerpt: '<img src=x onerror=alert(1)> ...«configuración»...',
            score: 1,
            updatedAt: '2026-07-13T12:00:00.000Z',
          },
        ],
        messages: [
          {
            messageId: 'm1',
            sessionId: 's2',
            sessionTitle: 'Otra sesión',
            role: 'assistant',
            excerpt: 'La «configuración» inicial',
            score: 1,
            createdAt: '2026-07-13T12:00:00.000Z',
          },
        ],
      }),
    );

    const wrapper = await mountSuspended(GlobalSearchModal, {
      props: { open: true },
    });
    await flushPromises();

    await wrapper.find('[data-testid="global-search-input"]').setValue('configuración');
    await waitForDebounce();

    expect(wrapper.text()).toContain('Conversaciones');
    expect(wrapper.text()).toContain('Mensajes');
    expect(wrapper.text()).toContain('Sesión de configuración');
    expect(wrapper.text()).toContain('Otra sesión');
    expect(wrapper.findAll('mark')).toHaveLength(2);
    expect(wrapper.findAll('mark')[0]!.text()).toBe('configuración');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
  });

  it('navigates with ArrowDown, ArrowUp, Enter and Escape', async () => {
    mockApi.searchGlobal.mockResolvedValue(
      buildResult({
        sessions: [
          {
            sessionId: 's1',
            title: 'Primera',
            excerpt: '...«configuración»...',
            score: 1,
            updatedAt: '2026-07-13T12:00:00.000Z',
          },
        ],
        messages: [
          {
            messageId: 'm1',
            sessionId: 's2',
            sessionTitle: 'Segunda',
            role: 'assistant',
            excerpt: 'La «configuración»',
            score: 1,
            createdAt: '2026-07-13T12:00:00.000Z',
          },
        ],
      }),
    );

    const wrapper = await mountSuspended(GlobalSearchModal, {
      props: { open: true },
    });
    await flushPromises();

    const input = wrapper.find('[data-testid="global-search-input"]');
    await input.setValue('configuración');
    await waitForDebounce();

    expect(wrapper.find('[data-testid="search-result-0"]').attributes('aria-selected')).toBe(
      'true',
    );

    await wrapper.find('[data-testid="global-search-modal"]').trigger('keydown', {
      key: 'ArrowDown',
    });
    expect(wrapper.find('[data-testid="search-result-1"]').attributes('aria-selected')).toBe(
      'true',
    );

    await wrapper.find('[data-testid="global-search-modal"]').trigger('keydown', {
      key: 'ArrowUp',
    });
    expect(wrapper.find('[data-testid="search-result-0"]').attributes('aria-selected')).toBe(
      'true',
    );

    await wrapper.find('[data-testid="global-search-modal"]').trigger('keydown', {
      key: 'ArrowDown',
    });
    await wrapper.find('[data-testid="global-search-modal"]').trigger('keydown', {
      key: 'Enter',
    });

    expect(wrapper.emitted('select')).toHaveLength(1);
    expect(wrapper.emitted('select')![0]).toEqual(['s2']);
    expect(wrapper.emitted('close')).toHaveLength(1);

    await wrapper.setProps({ open: true });
    await wrapper.find('[data-testid="global-search-modal"]').trigger('keydown', {
      key: 'Escape',
    });
    expect(wrapper.emitted('close')).toHaveLength(2);
  });

  it('shows the empty state when there are no matches', async () => {
    mockApi.searchGlobal.mockResolvedValue(buildResult({ query: 'nada' }));

    const wrapper = await mountSuspended(GlobalSearchModal, {
      props: { open: true },
    });
    await flushPromises();

    await wrapper.find('[data-testid="global-search-input"]').setValue('nada');
    await waitForDebounce();

    expect(mockApi.searchGlobal).toHaveBeenCalledWith('nada');
    expect(wrapper.find('[data-testid="search-empty"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Sin resultados');
  });

  it('shows an error state when the search fails', async () => {
    mockApi.searchGlobal.mockRejectedValue(new Error('network'));

    const wrapper = await mountSuspended(GlobalSearchModal, {
      props: { open: true },
    });
    await flushPromises();

    await wrapper.find('[data-testid="global-search-input"]').setValue('fallo');
    await waitForDebounce();

    expect(wrapper.find('[data-testid="search-error"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('No se pudo completar la búsqueda');
  });
});
