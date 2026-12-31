import { describe, it, expect, vi } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import ArtifactsDrawer from '../ArtifactsDrawer.vue';
import type { SessionArtifactsResponse } from '~/lib/types';

const artifactsFixture: SessionArtifactsResponse = {
  sessionId: 'session-1',
  files: [
    {
      id: 'file-1',
      sessionId: 'session-1',
      mediaType: 'image/png',
      fileName: 'captura.png',
      size: 2048,
      createdAt: '2026-01-01T10:00:00.000Z',
      url: '/api/v1/files/file-1',
    },
    {
      id: 'file-2',
      sessionId: 'session-1',
      mediaType: 'application/pdf',
      fileName: null,
      size: 512,
      createdAt: '2026-01-01T10:00:00.000Z',
      url: '/api/v1/files/file-2',
    },
  ],
  prototypes: [
    {
      slug: 'panel-sensores',
      title: 'Panel de sensores',
      description: 'Panel de ejemplo',
      entryFile: 'index.html',
      fileCount: 4,
      protected: true,
      previewUrl: 'https://preview.example/p/panel-sensores/token-1/',
      previewExpiresAt: '2026-01-02T10:00:00.000Z',
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    },
  ],
};

describe('ArtifactsDrawer', () => {
  it('renders session prototypes and files with metadata', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: artifactsFixture },
    });

    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Prototipos de esta sesión');
    expect(wrapper.text()).toContain('Panel de sensores');
    expect(wrapper.text()).toContain('panel-sensores');
    expect(wrapper.text()).toContain('4 archivos');
    expect(wrapper.text()).toContain('PROTEGIDO');

    expect(wrapper.text()).toContain('Archivos de la sesión');
    expect(wrapper.text()).toContain('captura.png');
    expect(wrapper.text()).toContain('image/png');
    expect(wrapper.text()).toContain('2.0 KB');
    expect(wrapper.text()).toContain('file-2');
    expect(wrapper.text()).toContain('application/pdf');
    expect(wrapper.text()).toContain('512 B');

    const previewLink = wrapper.find('[data-testid="artifact-preview-link"]');
    expect(previewLink.attributes('href')).toBe(artifactsFixture.prototypes[0].previewUrl);
    expect(previewLink.attributes('target')).toBe('_blank');
    expect(previewLink.attributes('rel')).toBe('noopener noreferrer');
  });

  it('adds ?inspect=1 and opens a new tab with opener null', async () => {
    const opened = { opener: window } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened);

    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: artifactsFixture },
    });

    await wrapper.find('[data-testid="artifact-inspect-button"]').trigger('click');

    expect(openSpy).toHaveBeenCalledTimes(1);
    const openedUrl = openSpy.mock.calls[0]?.[0];
    expect(typeof openedUrl).toBe('string');
    const parsed = new URL(String(openedUrl));
    expect(parsed.pathname).toBe('/p/panel-sensores/token-1/');
    expect(parsed.searchParams.get('inspect')).toBe('1');
    expect(opened.opener).toBeNull();

    openSpy.mockRestore();
  });

  it('emits download-zip with the prototype slug', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: artifactsFixture },
    });

    await wrapper.find('[data-testid="artifact-download-button"]').trigger('click');
    expect(wrapper.emitted('download-zip')).toEqual([['panel-sensores']]);
  });

  it('closes with the close button, backdrop and Escape key', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: artifactsFixture },
    });

    await wrapper.find('[data-testid="artifacts-close-button"]').trigger('click');
    await wrapper.find('[data-testid="artifacts-backdrop"]').trigger('click');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(wrapper.emitted('close')).toHaveLength(3);
  });

  it('emits refresh from the header and error state', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: null, error: 'Fallo de red' },
    });

    expect(wrapper.text()).toContain('Fallo de red');
    const retry = wrapper.findAll('button').find((button) => button.text().includes('Reintentar'));
    expect(retry).toBeDefined();
    await retry!.trigger('click');
    await wrapper.find('[data-testid="artifacts-refresh-button"]').trigger('click');
    expect(wrapper.emitted('refresh')).toHaveLength(2);
  });

  it('shows loading and empty states', async () => {
    const loadingWrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, loading: true, artifacts: null },
    });
    expect(loadingWrapper.text()).toContain('Cargando artifacts...');

    const emptyWrapper = await mountSuspended(ArtifactsDrawer, {
      props: {
        open: true,
        artifacts: { sessionId: 'session-1', files: [], prototypes: [] },
      },
    });
    expect(emptyWrapper.find('[data-testid="artifacts-empty"]').exists()).toBe(true);
  });

  it('renders nothing when closed', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: false, artifacts: artifactsFixture },
    });
    expect(wrapper.find('[data-testid="artifacts-drawer"]').exists()).toBe(false);
  });
});
