import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import ChatInput from '../ChatInput.vue';

const apiMocks = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  transcribeAudio: vi.fn(),
}));

const imageMocks = vi.hoisted(() => ({
  compressImageFile: vi.fn(),
}));

const audioMocks = vi.hoisted(() => ({
  blobToWav16k: vi.fn(),
}));

vi.mock('../../../composables/useNaviApi', () => ({
  useNaviApi: () => ({
    baseURL: 'http://localhost:3000/api/v1',
    uploadFile: apiMocks.uploadFile,
    transcribeAudio: apiMocks.transcribeAudio,
  }),
}));

vi.mock('~/lib/image', () => ({
  compressImageFile: imageMocks.compressImageFile,
}));

vi.mock('~/lib/audio', () => ({
  blobToWav16k: audioMocks.blobToWav16k,
}));

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

let createObjectURLMock: ReturnType<typeof vi.fn>;
let revokeObjectURLMock: ReturnType<typeof vi.fn>;
let objectUrlCounter = 0;

function makeImageFile(name = 'foto.png', type = 'image/png'): File {
  return new File(['image-bytes'], name, { type });
}

async function addFilesThroughInput(wrapper: ReturnType<typeof mount>, files: File[]) {
  const input = wrapper.find('[data-testid="image-file-input"]');
  Object.defineProperty(input.element, 'files', { value: files, configurable: true });
  await input.trigger('change');
}

describe('ChatInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    objectUrlCounter = 0;
    createObjectURLMock = vi.fn(() => `blob:mock-${++objectUrlCounter}`);
    revokeObjectURLMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURLMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURLMock,
      configurable: true,
      writable: true,
    });
    imageMocks.compressImageFile.mockImplementation(async (file: File) => ({
      blob: file,
      fileName: file.name,
      mediaType: file.type || 'image/jpeg',
    }));
  });

  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', {
      value: originalCreateObjectURL,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: originalRevokeObjectURL,
      configurable: true,
      writable: true,
    });
    vi.unstubAllGlobals();
  });

  it('renders a textarea and send button', () => {
    const wrapper = mount(ChatInput);
    expect(wrapper.find('textarea').exists()).toBe(true);
    expect(wrapper.find('button').exists()).toBe(true);
  });

  it('disables send button when text is empty', () => {
    const wrapper = mount(ChatInput);
    const button = wrapper.find('[data-testid="send-button"]');
    expect(button.attributes('disabled')).toBeDefined();
  });

  it('enables send button when text is not empty', async () => {
    const wrapper = mount(ChatInput);
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Hello');
    const button = wrapper.find('[data-testid="send-button"]');
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it('emits send on Enter without Shift', async () => {
    const wrapper = mount(ChatInput);
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Hello');
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false });
    expect(wrapper.emitted('send')).toHaveLength(1);
  });

  it('does not emit send on Shift+Enter', async () => {
    const wrapper = mount(ChatInput);
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Hello');
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('does not emit send when disabled', async () => {
    const wrapper = mount(ChatInput, { props: { disabled: true } });
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Hello');
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false });
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('shows the stop button instead of send while streaming and emits stop', async () => {
    const wrapper = mount(ChatInput, { props: { isStreaming: true } });

    expect(wrapper.find('[data-testid="stop-button"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="send-button"]').exists()).toBe(false);

    await wrapper.find('[data-testid="stop-button"]').trigger('click');
    expect(wrapper.emitted('stop')).toHaveLength(1);
  });

  it('renders the attach button and hidden file input', () => {
    const wrapper = mount(ChatInput);
    expect(wrapper.find('[data-testid="attach-image-button"]').exists()).toBe(true);
    const input = wrapper.find('[data-testid="image-file-input"]');
    expect(input.exists()).toBe(true);
    expect(input.attributes('type')).toBe('file');
    expect(input.attributes('accept')).toBe('image/*');
    expect(input.attributes('multiple')).toBeDefined();
  });

  it('adds selected images to the preview strip and can remove them', async () => {
    const wrapper = mount(ChatInput);
    const file = makeImageFile();

    await addFilesThroughInput(wrapper, [file]);

    const previews = wrapper.findAll('[data-testid="pending-image-preview"]');
    expect(previews).toHaveLength(1);
    expect(previews[0].attributes('src')).toBe('blob:mock-1');
    expect(previews[0].classes()).toContain('rounded-[4px]');
    expect(previews[0].classes()).toContain('border-border');

    await wrapper.find('[data-testid="remove-image-button"]').trigger('click');
    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(0);
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-1');
  });

  it('limits pending images to five', async () => {
    const wrapper = mount(ChatInput);
    const files = Array.from({ length: 7 }, (_, i) => makeImageFile(`foto-${i}.png`));

    await addFilesThroughInput(wrapper, files);

    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(5);
  });

  it('ignores non-image files and drops', async () => {
    const wrapper = mount(ChatInput);
    await addFilesThroughInput(wrapper, [new File(['doc'], 'notas.txt', { type: 'text/plain' })]);
    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(0);

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [makeImageFile('soltada.png')] },
    });
    wrapper.find('[data-testid="chat-input"]').element.dispatchEvent(dropEvent);
    await nextTick();

    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(1);
  });

  it('adds pasted images from the clipboard', async () => {
    const wrapper = mount(ChatInput);
    const textarea = wrapper.find('textarea');
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { files: [makeImageFile('pegada.png')], items: [] },
    });

    textarea.element.dispatchEvent(pasteEvent);
    await nextTick();

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(1);
  });

  it('compresses, uploads and emits send-with-attachments when images are pending', async () => {
    const compressedBlob = new Blob(['compressed'], { type: 'image/jpeg' });
    const uploaded = {
      id: 'file-1',
      mediaType: 'image/jpeg',
      fileName: 'foto.jpg',
      size: 10,
      url: '/api/v1/files/file-1',
    };
    imageMocks.compressImageFile.mockResolvedValue({
      blob: compressedBlob,
      fileName: 'foto.jpg',
      mediaType: 'image/jpeg',
    });
    apiMocks.uploadFile.mockResolvedValue(uploaded);

    const wrapper = mount(ChatInput, { props: { sessionId: 'session-1' } });
    await wrapper.find('textarea').setValue('Mira esta foto');
    await addFilesThroughInput(wrapper, [makeImageFile('foto.png', 'image/png')]);

    expect(wrapper.find('[data-testid="send-button"]').attributes('disabled')).toBeUndefined();

    await wrapper.find('[data-testid="send-button"]').trigger('click');
    await flushPromises();

    expect(imageMocks.compressImageFile).toHaveBeenCalledWith(expect.any(File));
    expect(apiMocks.uploadFile).toHaveBeenCalledWith('session-1', compressedBlob, 'foto.jpg');
    expect(wrapper.emitted('send-with-attachments')).toHaveLength(1);
    expect(wrapper.emitted('send-with-attachments')![0]).toEqual([
      { text: 'Mira esta foto', attachments: [uploaded] },
    ]);
    expect(wrapper.emitted('send')).toBeUndefined();
    expect(wrapper.findAll('[data-testid="pending-image-preview"]')).toHaveLength(0);
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-1');
  });

  it('shows the uploading status while images are being uploaded', async () => {
    let resolveUpload!: (value: unknown) => void;
    apiMocks.uploadFile.mockReturnValue(
      new Promise((resolve) => {
        resolveUpload = resolve;
      }),
    );

    const wrapper = mount(ChatInput, { props: { sessionId: 'session-1' } });
    await addFilesThroughInput(wrapper, [makeImageFile()]);

    await wrapper.find('[data-testid="send-button"]').trigger('click');
    await nextTick();

    expect(wrapper.text()).toContain('Subiendo imágenes...');

    resolveUpload({
      id: 'file-1',
      mediaType: 'image/png',
      fileName: 'foto.png',
      size: 10,
      url: '/api/v1/files/file-1',
    });
    await flushPromises();

    expect(wrapper.text()).not.toContain('Subiendo imágenes...');
  });

  it('does not upload images when no sessionId is provided', async () => {
    const wrapper = mount(ChatInput);
    await addFilesThroughInput(wrapper, [makeImageFile()]);

    await wrapper.find('[data-testid="send-button"]').trigger('click');
    await flushPromises();

    expect(apiMocks.uploadFile).not.toHaveBeenCalled();
    expect(wrapper.emitted('send-with-attachments')).toBeUndefined();
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('revokes object URLs when unmounted', async () => {
    const wrapper = mount(ChatInput);
    await addFilesThroughInput(wrapper, [makeImageFile()]);

    wrapper.unmount();

    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-1');
  });

  describe('voice transcription', () => {
    class FakeMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      state = 'inactive';
      mimeType = 'audio/webm;codecs=opus';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      constructor(
        public stream: MediaStream,
        _options?: MediaRecorderOptions,
      ) {}

      start() {
        this.state = 'recording';
      }

      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({
          data: new Blob(['audio-chunk'], { type: 'audio/webm;codecs=opus' }),
        });
        this.onstop?.();
      }
    }

    function stubMicrophone() {
      vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
      vi.stubGlobal('navigator', {
        mediaDevices: {
          getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [{ stop: vi.fn() }],
          }),
        },
      });
    }

    async function recordAndFinish(wrapper: ReturnType<typeof mount>) {
      const mic = wrapper.find('[data-testid="mic-button"]');
      await mic.trigger('click');
      await flushPromises();
      await mic.trigger('click');
      await flushPromises();
    }

    it('uploads the raw blob when acceptsRawAudio is true', async () => {
      stubMicrophone();
      apiMocks.transcribeAudio.mockResolvedValue({ text: 'hola mundo' });

      const wrapper = mount(ChatInput, { props: { acceptsRawAudio: true } });
      await recordAndFinish(wrapper);

      expect(audioMocks.blobToWav16k).not.toHaveBeenCalled();
      expect(apiMocks.transcribeAudio).toHaveBeenCalledWith(expect.any(Blob));
      expect(wrapper.emitted('transcribed')).toEqual([['hola mundo']]);
      wrapper.unmount();
    });

    it('converts to WAV when acceptsRawAudio is false', async () => {
      stubMicrophone();
      const wav = new Blob(['wav'], { type: 'audio/wav' });
      audioMocks.blobToWav16k.mockResolvedValue(wav);
      apiMocks.transcribeAudio.mockResolvedValue({ text: 'hola' });

      const wrapper = mount(ChatInput, { props: { acceptsRawAudio: false } });
      await recordAndFinish(wrapper);

      expect(audioMocks.blobToWav16k).toHaveBeenCalledWith(expect.any(Blob));
      expect(apiMocks.transcribeAudio).toHaveBeenCalledWith(wav);
      wrapper.unmount();
    });

    it('falls back to the original blob when WAV conversion fails', async () => {
      stubMicrophone();
      audioMocks.blobToWav16k.mockRejectedValue(new Error('decode failed'));
      apiMocks.transcribeAudio.mockResolvedValue({ text: 'hola' });

      const wrapper = mount(ChatInput, { props: { acceptsRawAudio: false } });
      await recordAndFinish(wrapper);

      expect(apiMocks.transcribeAudio).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'audio/webm;codecs=opus' }),
      );
      expect(wrapper.emitted('transcribed')).toEqual([['hola']]);
      wrapper.unmount();
    });
  });

  describe('slash skill autocomplete', () => {
    const skills = [
      {
        slug: 'review',
        name: 'Revisar código',
        description: 'Revisa cambios locales',
        command: 'review',
        tags: ['code'],
      },
      {
        slug: 'resumen',
        name: 'Resumen ejecutivo',
        description: 'Genera un resumen',
        command: 'summarize',
        tags: ['docs'],
      },
    ];

    it('shows matching skills and completes the command on click', async () => {
      const wrapper = mount(ChatInput, { props: { skills } });
      const textarea = wrapper.find('textarea');
      await textarea.setValue('/rev');

      const menu = wrapper.find('[data-testid="slash-menu"]');
      expect(menu.exists()).toBe(true);
      const options = wrapper.findAll('[data-testid="slash-menu-option"]');
      expect(options).toHaveLength(1);
      expect(options[0].text()).toContain('/review');
      expect(options[0].text()).toContain('Revisar código');

      await options[0].trigger('click');
      expect((textarea.element as HTMLTextAreaElement).value).toBe('/review ');
      expect(wrapper.find('[data-testid="slash-menu"]').exists()).toBe(false);
    });

    it('navigates with ArrowDown/ArrowUp and completes with Enter or Tab', async () => {
      const wrapper = mount(ChatInput, { props: { skills } });
      const textarea = wrapper.find('textarea');
      await textarea.setValue('/');

      expect(wrapper.findAll('[data-testid="slash-menu-option"]')).toHaveLength(2);

      await textarea.trigger('keydown', { key: 'ArrowDown' });
      expect(
        wrapper.findAll('[data-testid="slash-menu-option"]')[1].attributes('aria-selected'),
      ).toBe('true');

      await textarea.trigger('keydown', { key: 'ArrowUp' });
      expect(
        wrapper.findAll('[data-testid="slash-menu-option"]')[0].attributes('aria-selected'),
      ).toBe('true');

      await textarea.trigger('keydown', { key: 'Tab' });
      expect((textarea.element as HTMLTextAreaElement).value).toBe('/review ');
      expect(wrapper.emitted('send')).toBeUndefined();

      await textarea.setValue('/');
      await textarea.trigger('keydown', { key: 'ArrowDown' });
      await textarea.trigger('keydown', { key: 'Enter' });
      expect((textarea.element as HTMLTextAreaElement).value).toBe('/summarize ');
      expect(wrapper.emitted('send')).toBeUndefined();
    });

    it('closes the menu with Escape', async () => {
      const wrapper = mount(ChatInput, { props: { skills } });
      const textarea = wrapper.find('textarea');
      await textarea.setValue('/');
      expect(wrapper.find('[data-testid="slash-menu"]').exists()).toBe(true);

      await textarea.trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('[data-testid="slash-menu"]').exists()).toBe(false);
    });

    it('does not show the menu for regular text', async () => {
      const wrapper = mount(ChatInput, { props: { skills } });
      await wrapper.find('textarea').setValue('hola /review');
      expect(wrapper.find('[data-testid="slash-menu"]').exists()).toBe(false);
    });
  });

  describe('mid-run queue and redirect', () => {
    it('keeps the composer enabled and shows queue/redirect/stop actions', async () => {
      const wrapper = mount(ChatInput, {
        props: { isStreaming: true, allowMidRunInput: true },
      });

      expect(wrapper.find('[data-testid="queue-button"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="redirect-button"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="stop-button"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="send-button"]').exists()).toBe(false);
      expect(wrapper.find('textarea').attributes('disabled')).toBeUndefined();
      expect(
        wrapper.find('[data-testid="attach-image-button"]').attributes('disabled'),
      ).toBeUndefined();
    });

    it('hides queue and redirect buttons when allowMidRunInput is false', () => {
      const wrapper = mount(ChatInput, { props: { isStreaming: true } });
      expect(wrapper.find('[data-testid="queue-button"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="redirect-button"]').exists()).toBe(false);
    });

    it('emits queue and redirect with text and empty attachments', async () => {
      const wrapper = mount(ChatInput, {
        props: { isStreaming: true, allowMidRunInput: true },
      });
      const textarea = wrapper.find('textarea');
      await textarea.setValue('Mensaje en cola');

      await wrapper.find('[data-testid="queue-button"]').trigger('click');
      await flushPromises();
      expect(wrapper.emitted('queue')).toEqual([[{ text: 'Mensaje en cola', attachments: [] }]]);
      expect(wrapper.emitted('send')).toBeUndefined();

      await textarea.setValue('Redirigir ahora');
      await wrapper.find('[data-testid="redirect-button"]').trigger('click');
      await flushPromises();
      expect(wrapper.emitted('redirect')).toEqual([[{ text: 'Redirigir ahora', attachments: [] }]]);
    });

    it('emits queue on Enter instead of send during mid-run input', async () => {
      const wrapper = mount(ChatInput, {
        props: { isStreaming: true, allowMidRunInput: true },
      });
      const textarea = wrapper.find('textarea');
      await textarea.setValue('Siguiente paso');
      await textarea.trigger('keydown', { key: 'Enter', shiftKey: false });
      await flushPromises();

      expect(wrapper.emitted('queue')).toEqual([[{ text: 'Siguiente paso', attachments: [] }]]);
      expect(wrapper.emitted('send')).toBeUndefined();
    });

    it('uploads pending images before emitting queue', async () => {
      const uploaded = {
        id: 'file-1',
        mediaType: 'image/png',
        fileName: 'foto.png',
        size: 10,
        url: '/api/v1/files/file-1',
      };
      apiMocks.uploadFile.mockResolvedValue(uploaded);

      const wrapper = mount(ChatInput, {
        props: { isStreaming: true, allowMidRunInput: true, sessionId: 'session-1' },
      });
      await wrapper.find('textarea').setValue('Con imagen');
      await addFilesThroughInput(wrapper, [makeImageFile()]);

      await wrapper.find('[data-testid="queue-button"]').trigger('click');
      await flushPromises();

      expect(imageMocks.compressImageFile).toHaveBeenCalled();
      expect(apiMocks.uploadFile).toHaveBeenCalledWith('session-1', expect.any(Blob), 'foto.png');
      expect(wrapper.emitted('queue')).toEqual([[{ text: 'Con imagen', attachments: [uploaded] }]]);
    });
  });
});
