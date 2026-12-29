/**
 * Client-side image helpers for the chat composer.
 *
 * Images are downscaled before upload to keep multimodal requests small. When
 * the runtime has no Canvas/createImageBitmap support (SSR, tests) or the file
 * is an animated GIF, the original file is returned untouched.
 */

export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
}

export interface CompressedImage {
  blob: Blob;
  fileName: string;
  mediaType: string;
}

const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_QUALITY = 0.82;
const OUTPUT_MEDIA_TYPE = 'image/jpeg';
const OUTPUT_EXTENSION = 'jpg';

function originalImage(file: File): CompressedImage {
  return {
    blob: file,
    fileName: file.name,
    mediaType: file.type || OUTPUT_MEDIA_TYPE,
  };
}

function replaceExtension(fileName: string, extension: string): string {
  const withoutExtension = fileName.replace(/\.[^./\\]+$/, '');
  return `${withoutExtension || 'image'}.${extension}`;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImage> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const original = originalImage(file);

  // GIFs may be animated; re-encoding would lose the animation.
  if (file.type === 'image/gif') return original;
  if (typeof createImageBitmap !== 'function') return original;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return original;
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return original;
  }

  try {
    const { width, height } = bitmap;
    if (!width || !height) return original;

    const resized = width > maxDimension || height > maxDimension;
    const scale = resized ? maxDimension / Math.max(width, height) : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return original;

    // JPEG has no alpha channel; fill with white so transparent PNGs do not
    // turn black when re-encoded.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    const blob = await canvasToBlob(canvas, OUTPUT_MEDIA_TYPE, quality);
    if (!blob || blob.size === 0) return original;
    if (!resized && blob.size >= file.size) return original;

    return {
      blob,
      fileName: replaceExtension(file.name, OUTPUT_EXTENSION),
      mediaType: OUTPUT_MEDIA_TYPE,
    };
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}
