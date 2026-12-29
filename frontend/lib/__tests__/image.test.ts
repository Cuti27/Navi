import { describe, it, expect, vi, afterEach } from 'vitest';
import { compressImageFile } from '../image';

interface FakeCanvasOptions {
  output?: Blob | null;
  contextAvailable?: boolean;
  width?: number;
  height?: number;
}

function stubCanvasEnvironment(options: FakeCanvasOptions = {}) {
  const drawImage = vi.fn();
  const fillRect = vi.fn();
  const toBlob = vi.fn(
    (callback: (blob: Blob | null) => void, type?: string, _quality?: number) => {
      callback(
        options.output === undefined
          ? new Blob(['compressed-image'], { type: type ?? 'image/jpeg' })
          : options.output,
      );
    },
  );
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() =>
      options.contextAvailable === false ? null : { fillStyle: '', fillRect, drawImage },
    ),
    toBlob,
  };
  const createElement = vi.fn((tag: string) => {
    if (tag === 'canvas') return canvas;
    throw new Error(`Unexpected element: ${tag}`);
  });
  vi.stubGlobal('document', { createElement });
  const close = vi.fn();
  const createImageBitmap = vi.fn(async () => ({
    width: options.width ?? 3200,
    height: options.height ?? 1600,
    close,
  }));
  vi.stubGlobal('createImageBitmap', createImageBitmap);
  return { canvas, createElement, createImageBitmap, toBlob, drawImage, close };
}

function makeFile(content = 'image-bytes', name = 'foto.png', type = 'image/png'): File {
  return new File([content], name, { type });
}

describe('compressImageFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns GIF files untouched', async () => {
    stubCanvasEnvironment();
    const file = makeFile('gif-data', 'animado.gif', 'image/gif');

    const result = await compressImageFile(file);

    expect(result.blob).toBe(file);
    expect(result.fileName).toBe('animado.gif');
    expect(result.mediaType).toBe('image/gif');
  });

  it('returns the original file when createImageBitmap is unavailable', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const file = makeFile();

    const result = await compressImageFile(file);

    expect(result.blob).toBe(file);
    expect(result.fileName).toBe('foto.png');
    expect(result.mediaType).toBe('image/png');
  });

  it('falls back to image/jpeg media type when the file has no type', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const file = makeFile('raw', 'sin-tipo', '');

    const result = await compressImageFile(file);

    expect(result.blob).toBe(file);
    expect(result.mediaType).toBe('image/jpeg');
  });

  it('downscales large images keeping aspect ratio and exports JPEG', async () => {
    const env = stubCanvasEnvironment();

    const result = await compressImageFile(makeFile('original-bytes', 'grande.png', 'image/png'));

    expect(env.createImageBitmap).toHaveBeenCalledOnce();
    expect(env.canvas.width).toBe(1600);
    expect(env.canvas.height).toBe(800);
    expect(env.drawImage).toHaveBeenCalledOnce();
    expect(env.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.82);
    expect(env.close).toHaveBeenCalledOnce();
    expect(result.fileName).toBe('grande.jpg');
    expect(result.mediaType).toBe('image/jpeg');
    expect(result.blob.type).toBe('image/jpeg');
  });

  it('respects custom maxDimension and quality options', async () => {
    const env = stubCanvasEnvironment();

    await compressImageFile(makeFile(), { maxDimension: 800, quality: 0.6 });

    expect(env.canvas.width).toBe(800);
    expect(env.canvas.height).toBe(400);
    expect(env.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.6);
  });

  it('returns the original when the image is not resized and output is larger', async () => {
    const output = new Blob(['a-much-larger-output-blob'], { type: 'image/jpeg' });
    const env = stubCanvasEnvironment({ output, width: 100, height: 100 });
    const file = makeFile('x', 'pequena.png', 'image/png');

    const result = await compressImageFile(file);

    expect(env.canvas.width).toBe(100);
    expect(env.canvas.height).toBe(100);
    expect(result.blob).toBe(file);
    expect(result.fileName).toBe('pequena.png');
    expect(result.mediaType).toBe('image/png');
  });

  it('keeps the re-encoded output when a large image is resized', async () => {
    const output = new Blob(['resized-output'], { type: 'image/jpeg' });
    stubCanvasEnvironment({ output });

    const result = await compressImageFile(makeFile('x', 'grande.png', 'image/png'));

    expect(result.blob).toBe(output);
    expect(result.mediaType).toBe('image/jpeg');
  });

  it('returns the original when canvas 2d context is unavailable', async () => {
    stubCanvasEnvironment({ contextAvailable: false });
    const file = makeFile();

    const result = await compressImageFile(file);

    expect(result.blob).toBe(file);
    expect(result.fileName).toBe('foto.png');
  });

  it('returns the original when decoding fails', async () => {
    stubCanvasEnvironment();
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decode failed')));
    const file = makeFile();

    const result = await compressImageFile(file);

    expect(result.blob).toBe(file);
  });
});
