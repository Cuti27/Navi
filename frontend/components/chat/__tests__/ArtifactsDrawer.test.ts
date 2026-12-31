import { describe, it, expect, vi } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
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
      files: [
        { path: 'index.html', size: 120 },
        { path: 'src/app.ts', size: 2048 },
      ],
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

  it('lists prototype code files and opens an inline viewer on click', async () => {
    const content = {
      slug: 'panel-sensores',
      path: 'index.html',
      content: '<!doctype html>\n<h1>Panel</h1>',
      size: 120,
      mediaType: 'text/html',
    };
    const loadPrototypeFile = vi.fn().mockResolvedValue(content);
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: { open: true, artifacts: artifactsFixture, loadPrototypeFile },
    });

    const filesSection = wrapper.find('[data-testid="artifact-proto-files"]');
    expect(filesSection.exists()).toBe(true);
    expect(filesSection.text()).toContain('Ficheros de código');
    const fileButtons = wrapper.findAll('[data-testid="artifact-proto-file"]');
    expect(fileButtons).toHaveLength(2);
    expect(fileButtons[0]!.text()).toContain('index.html');
    expect(fileButtons[0]!.text()).toContain('120 B');
    expect(fileButtons[1]!.text()).toContain('src/app.ts');
    expect(fileButtons[1]!.text()).toContain('2.0 KB');

    await fileButtons[0]!.trigger('click');
    await flushPromises();

    expect(loadPrototypeFile).toHaveBeenCalledWith('panel-sensores', 'index.html');
    const viewer = wrapper.find('[data-testid="artifact-code-viewer"]');
    expect(viewer.exists()).toBe(true);
    expect(viewer.text()).toContain('index.html');
    expect(viewer.text()).toContain('2 líneas');
    expect(viewer.text()).toContain('<!doctype html>');
    expect(viewer.find('pre code').text()).toContain('<h1>Panel</h1>');
  });

  it('extracts fenced code blocks from assistant messages and toggles preview', async () => {
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: {
        open: true,
        artifacts: { sessionId: 'session-1', files: [], prototypes: [] },
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: 'Mira:\n```ts\nconst x = 1;\nconsole.log(x);\n```\nListo',
          },
          {
            id: 'm2',
            role: 'user',
            content: '```js\nignored();\n```',
          },
          {
            id: 'm3',
            role: 'assistant',
            content: '```python\nprint("hola")\n```',
          },
          {
            id: 'm4',
            role: 'assistant',
            content: '```unknownlang\nplain text\n```',
          },
        ],
      },
    });

    const section = wrapper.find('[data-testid="artifacts-code-blocks"]');
    expect(section.exists()).toBe(true);
    expect(section.text()).toContain('Código del chat');
    expect(section.text()).toContain('snippet-1.ts');
    expect(section.text()).toContain('snippet-2.py');
    expect(section.text()).toContain('snippet-3.txt');
    expect(section.text()).not.toContain('ignored()');
    expect(section.text()).toContain('ts · 2 líneas');

    expect(section.find('pre').exists()).toBe(false);
    await section.find('[data-testid="artifact-code-block-toggle"]').trigger('click');
    expect(section.find('pre code').text()).toContain('const x = 1;');
    await section.find('[data-testid="artifact-code-block-toggle"]').trigger('click');
    expect(section.find('pre').exists()).toBe(false);
  });

  it('copies and downloads prototype code and chat snippets', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:code-file');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickedAnchors: HTMLAnchorElement[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedAnchors.push(this);
    });

    const content = {
      slug: 'panel-sensores',
      path: 'src/app.ts',
      content: 'export const answer = 42;',
      size: 2048,
      mediaType: 'text/typescript',
    };
    const loadPrototypeFile = vi.fn().mockResolvedValue(content);
    const wrapper = await mountSuspended(ArtifactsDrawer, {
      props: {
        open: true,
        artifacts: artifactsFixture,
        loadPrototypeFile,
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: '```ts\nconst y = 2;\n```',
          },
        ],
      },
    });

    await wrapper.findAll('[data-testid="artifact-proto-file"]')[1]!.trigger('click');
    await flushPromises();

    await wrapper.find('[data-testid="artifact-code-copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(content.content);

    await wrapper.find('[data-testid="artifact-code-download"]').trigger('click');
    expect(createObjectURLSpy).toHaveBeenCalledWith(expect.any(Blob));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedAnchors[0]?.download).toBe('app.ts');
    expect(clickedAnchors[0]?.href).toContain('blob:code-file');
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:code-file');

    await wrapper.find('[data-testid="artifact-code-block-copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('const y = 2;');

    await wrapper.find('[data-testid="artifact-code-block-download"]').trigger('click');
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(clickedAnchors[1]?.download).toBe('snippet-1.ts');
    expect(revokeObjectURLSpy).toHaveBeenCalledTimes(2);

    clickSpy.mockRestore();
    createObjectURLSpy.mockRestore();
    revokeObjectURLSpy.mockRestore();
  });
});
