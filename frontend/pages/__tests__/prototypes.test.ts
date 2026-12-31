import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { useNuxtApp } from '#imports';
import type { PrototypeSummary } from '~/lib/types';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase: 'http://localhost:3000/api/v1' },
}));

const mockApi = vi.hoisted(() => ({
  getPrototypes: vi.fn(),
  createPrototypePreviewToken: vi.fn(),
  promotePrototype: vi.fn(),
  deletePrototype: vi.fn(),
  setPrototypePin: vi.fn(),
  clearPrototypePin: vi.fn(),
  downloadPrototypeZip: vi.fn(),
  createSession: vi.fn(),
  ensurePrototypeSession: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildPrototype(overrides: Partial<PrototypeSummary> = {}): PrototypeSummary {
  return {
    slug: 'demo',
    title: 'Panel de sensores',
    description: 'Prototipo móvil para revisar sensores del homelab',
    entryFile: 'index.html',
    fileCount: 3,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-02T12:30:00.000Z',
    previewUrl: 'http://localhost:3002/p/demo/token-1/',
    previewExpiresAt: '2026-01-03T12:30:00.000Z',
    ...overrides,
  };
}

function findButton(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('button').find((button) => button.text().includes(text));
}

describe('prototypes page', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApi.getPrototypes.mockResolvedValue([]);
    mockApi.createPrototypePreviewToken.mockResolvedValue({
      previewUrl: 'http://localhost:3002/p/demo/fresh-token/',
      expiresAt: '2026-01-04T12:30:00.000Z',
    });
    mockApi.promotePrototype.mockResolvedValue({
      slug: 'demo',
      projectPath: 'projects/demo',
      promotedAt: '2026-01-04T12:30:00.000Z',
    });
    mockApi.deletePrototype.mockResolvedValue(undefined);
    mockApi.setPrototypePin.mockResolvedValue({ slug: 'demo', protected: true });
    mockApi.clearPrototypePin.mockResolvedValue({ slug: 'demo', protected: false });
    mockApi.downloadPrototypeZip.mockResolvedValue(
      new Blob(['zip-content'], { type: 'application/zip' }),
    );
    mockApi.ensurePrototypeSession.mockReset();
    mockApi.createSession.mockResolvedValue({
      id: 'session-1',
      title: 'Prototipo: Panel de sensores',
      contextSummary: null,
      createdAt: '2026-01-04T12:30:00.000Z',
      updatedAt: '2026-01-04T12:30:00.000Z',
    });
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('renders the empty state with a helpful hint', async () => {
    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    expect(mockApi.getPrototypes).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="prototypes-empty"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Pide un prototipo en el chat y aparecerá aquí');
  });

  it('renders prototype cards with metadata and external preview link', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    expect(wrapper.text()).toContain('Panel de sensores');
    expect(wrapper.text()).toContain('demo');
    expect(wrapper.text()).toContain('Prototipo móvil para revisar sensores del homelab');
    expect(wrapper.text()).toContain('3 archivos');

    const link = wrapper.find('a[data-testid="preview-link"]');
    expect(link.exists()).toBe(true);
    expect(link.attributes('href')).toBe(proto.previewUrl);
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });

  it('refreshes the preview token, opens a new tab and nulls opener without popup warning', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);
    const opened = { opener: window } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const previewButton = findButton(wrapper, 'Abrir preview');
    expect(previewButton).toBeTruthy();
    await previewButton!.trigger('click');
    await flushPromises();

    expect(mockApi.createPrototypePreviewToken).toHaveBeenCalledWith('demo');
    expect(openSpy).toHaveBeenCalledWith('http://localhost:3002/p/demo/fresh-token/', '_blank');
    expect(opened.opener).toBeNull();

    const link = wrapper.find('a[data-testid="preview-link"]');
    expect(link.attributes('href')).toBe('http://localhost:3002/p/demo/fresh-token/');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
    expect(wrapper.text()).not.toContain('Ventana bloqueada por el navegador');
  });

  it('shows the popup blocked notice when window.open returns null', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);
    vi.spyOn(window, 'open').mockReturnValue(null);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const previewButton = findButton(wrapper, 'Abrir preview');
    expect(previewButton).toBeTruthy();
    await previewButton!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Ventana bloqueada por el navegador');
  });

  it('asks for inline confirmation before deleting and removes the card after confirming', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const deleteButton = findButton(wrapper, 'Borrar');
    expect(deleteButton).toBeTruthy();
    await deleteButton!.trigger('click');

    expect(wrapper.find('[data-testid="confirm-delete"]').exists()).toBe(true);
    expect(mockApi.deletePrototype).not.toHaveBeenCalled();

    const confirmButton = wrapper
      .find('[data-testid="confirm-delete"]')
      .findAll('button')
      .find((button) => button.text().trim() === 'Confirmar');
    expect(confirmButton).toBeTruthy();
    await confirmButton!.trigger('click');
    await flushPromises();

    expect(mockApi.deletePrototype).toHaveBeenCalledWith('demo');
    expect(wrapper.find('[data-testid="prototype-card-demo"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Pide un prototipo en el chat y aparecerá aquí');
  });

  it('asks for inline confirmation before promoting and shows the promoted path', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const promoteButton = findButton(wrapper, 'Promover');
    expect(promoteButton).toBeTruthy();
    await promoteButton!.trigger('click');

    expect(wrapper.find('[data-testid="confirm-promote"]').exists()).toBe(true);
    expect(mockApi.promotePrototype).not.toHaveBeenCalled();
    expect(wrapper.text()).not.toContain('projects/demo');

    const confirmButton = wrapper
      .find('[data-testid="confirm-promote"]')
      .findAll('button')
      .find((button) => button.text().trim() === 'Confirmar');
    expect(confirmButton).toBeTruthy();
    await confirmButton!.trigger('click');
    await flushPromises();

    expect(mockApi.promotePrototype).toHaveBeenCalledWith('demo');
    expect(wrapper.text()).toContain('projects/demo');
  });

  it('shows a clear error when promoting returns 409', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);
    mockApi.promotePrototype.mockRejectedValue({ statusCode: 409 });

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await findButton(wrapper, 'Promover')!.trigger('click');
    const confirmButton = wrapper
      .find('[data-testid="confirm-promote"]')
      .findAll('button')
      .find((button) => button.text().trim() === 'Confirmar');
    await confirmButton!.trigger('click');
    await flushPromises();

    expect(mockApi.promotePrototype).toHaveBeenCalledWith('demo');
    expect(wrapper.text()).toContain('Ya existe un proyecto con ese slug');
  });

  it('shows the PROTEGIDO badge only for protected prototypes', async () => {
    mockApi.getPrototypes.mockResolvedValue([
      buildPrototype({ slug: 'publico', protected: false }),
      buildPrototype({ slug: 'privado', title: 'Panel privado', protected: true }),
    ]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const protectedBadge = wrapper.find(
      '[data-testid="prototype-card-privado"] [data-testid="prototype-pin-badge"]',
    );
    expect(protectedBadge.exists()).toBe(true);
    expect(protectedBadge.text()).toContain('PROTEGIDO');
    expect(
      wrapper
        .find('[data-testid="prototype-card-publico"] [data-testid="prototype-pin-badge"]')
        .exists(),
    ).toBe(false);
  });

  it('saves a valid PIN inline and updates the protected badge', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="prototype-pin-badge"]').exists()).toBe(false);
    await wrapper.find('[data-testid="pin-button"]').trigger('click');
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(true);

    const input = wrapper.find('[data-testid="pin-input"]');
    expect(input.attributes('type')).toBe('password');
    expect(input.attributes('inputmode')).toBe('numeric');
    expect(input.attributes('placeholder')).toBe('PIN (4-32 caracteres sin espacios)');

    await input.setValue('1234');
    await wrapper.find('[data-testid="pin-save-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.setPrototypePin).toHaveBeenCalledWith('demo', '1234');
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="prototype-pin-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="prototype-pin-badge"]').text()).toContain('PROTEGIDO');
    expect(wrapper.text()).toContain('PIN de acceso activado');

    await wrapper.find('[data-testid="pin-button"]').trigger('click');
    const reopenedInput = wrapper.find('[data-testid="pin-input"]').element;
    expect(reopenedInput instanceof HTMLInputElement ? reopenedInput.value : '').toBe('');
  });

  it('rejects short or whitespace PINs inline without calling the API', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="pin-button"]').trigger('click');
    const input = wrapper.find('[data-testid="pin-input"]');

    await input.setValue('12');
    await wrapper.find('[data-testid="pin-save-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.setPrototypePin).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pin-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pin-error"]').text()).toContain(
      'entre 4 y 32 caracteres sin espacios',
    );

    await input.setValue('12 34');
    await wrapper.find('[data-testid="pin-save-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.setPrototypePin).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(true);
  });

  it('clears the PIN inline and removes the protected badge', async () => {
    const proto = buildPrototype({ protected: true });
    mockApi.getPrototypes.mockResolvedValue([proto]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="prototype-pin-badge"]').exists()).toBe(true);
    await wrapper.find('[data-testid="pin-button"]').trigger('click');
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(true);

    const clearButton = wrapper.find('[data-testid="pin-clear-button"]');
    expect(clearButton.exists()).toBe(true);
    expect(clearButton.text()).toContain('Quitar PIN');
    await clearButton.trigger('click');
    await flushPromises();

    expect(mockApi.clearPrototypePin).toHaveBeenCalledWith('demo');
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="prototype-pin-badge"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('PIN de acceso eliminado');
  });

  it('closes confirmation panels when opening the PIN panel', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await findButton(wrapper, 'Borrar')!.trigger('click');
    expect(wrapper.find('[data-testid="confirm-delete"]').exists()).toBe(true);

    await wrapper.find('[data-testid="pin-button"]').trigger('click');
    expect(wrapper.find('[data-testid="confirm-delete"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pin-panel"]').exists()).toBe(true);
  });

  it('creates a session and opens the chat with the edit draft when using Editar con Navi', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="edit-with-navi-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.createSession).toHaveBeenCalledWith('Prototipo: Panel de sensores');
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/chat/session-1',
      query: {
        draft:
          'Quiero modificar el prototipo "demo" (Panel de sensores). Lee primero sus archivos y dime qué cambios aplicamos: ',
      },
    });
  });

  it('reuses the canonical prototype session when Editar con Navi succeeds', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);
    mockApi.ensurePrototypeSession.mockResolvedValue({ sessionId: 'session-demo', created: false });
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="edit-with-navi-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.ensurePrototypeSession).toHaveBeenCalledWith('demo');
    expect(mockApi.createSession).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/chat/session-demo',
      query: {
        draft:
          'Quiero modificar el prototipo "demo" (Panel de sensores). Lee primero sus archivos y dime qué cambios aplicamos: ',
      },
    });
  });

  it('falls back to creating a session when ensurePrototypeSession returns 404', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    mockApi.ensurePrototypeSession.mockRejectedValue({ statusCode: 404 });
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="edit-with-navi-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.ensurePrototypeSession).toHaveBeenCalledWith('demo');
    expect(mockApi.createSession).toHaveBeenCalledWith('Prototipo: Panel de sensores');
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/chat/session-1',
      query: {
        draft:
          'Quiero modificar el prototipo "demo" (Panel de sensores). Lee primero sus archivos y dime qué cambios aplicamos: ',
      },
    });
  });

  it('shows an inline error when Editar con Navi fails', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    mockApi.createSession.mockRejectedValue(new Error('network'));
    const pushSpy = vi.spyOn(useNuxtApp().$router, 'push').mockResolvedValue(undefined);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="edit-with-navi-button"]').trigger('click');
    await flushPromises();

    expect(pushSpy).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('No se pudo abrir una sesión para editar el prototipo');
  });

  it('downloads the prototype ZIP through a temporary object URL and revokes it', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    const createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:prototype-zip');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickedAnchors: HTMLAnchorElement[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedAnchors.push(this);
    });

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="download-zip-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.downloadPrototypeZip).toHaveBeenCalledWith('demo');
    expect(createObjectURLSpy).toHaveBeenCalledWith(expect.any(Blob));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const clickedAnchor = clickedAnchors[0];
    expect(clickedAnchor).toBeDefined();
    expect(clickedAnchor?.download).toBe('demo.zip');
    expect(clickedAnchor?.href).toContain('blob:prototype-zip');
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:prototype-zip');
  });

  it('shows an inline error when downloading the ZIP fails', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    mockApi.downloadPrototypeZip.mockRejectedValue(new Error('download failed'));

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="download-zip-button"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('No se pudo descargar el ZIP del prototipo');
  });

  it('opens Inspect with a fresh token and the inspect flag, nulling opener', async () => {
    const proto = buildPrototype();
    mockApi.getPrototypes.mockResolvedValue([proto]);
    const opened = { opener: window } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="open-inspect-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.createPrototypePreviewToken).toHaveBeenCalledWith('demo');
    expect(openSpy).toHaveBeenCalledWith(
      'http://localhost:3002/p/demo/fresh-token/?inspect=1',
      '_blank',
    );
    expect(opened.opener).toBeNull();
    expect(wrapper.text()).not.toContain('Ventana bloqueada por el navegador');
  });

  it('shows the popup blocked notice when Inspect window.open returns null', async () => {
    mockApi.getPrototypes.mockResolvedValue([buildPrototype()]);
    vi.spyOn(window, 'open').mockReturnValue(null);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    await wrapper.find('[data-testid="open-inspect-button"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Ventana bloqueada por el navegador');
  });

  it('links to the source chat session only when sessionId is present', async () => {
    mockApi.getPrototypes.mockResolvedValue([
      buildPrototype({ slug: 'con-sesion', sessionId: 'session-42' }),
      buildPrototype({ slug: 'sin-sesion', sessionId: undefined }),
    ]);

    const { default: PrototypesPage } = await import('../../pages/prototypes.vue');
    const wrapper = await mountSuspended(PrototypesPage);
    await flushPromises();

    const link = wrapper.find('[data-testid="prototype-session-link"]');
    expect(link.exists()).toBe(true);
    expect(link.attributes('href')).toBe('/chat/session-42');
    expect(link.text()).toContain('Ver chat');

    const withSession = wrapper.find('[data-testid="prototype-card-con-sesion"]');
    expect(withSession.find('[data-testid="prototype-session-link"]').exists()).toBe(true);
    const withoutSession = wrapper.find('[data-testid="prototype-card-sin-sesion"]');
    expect(withoutSession.find('[data-testid="prototype-session-link"]').exists()).toBe(false);
  });
});
