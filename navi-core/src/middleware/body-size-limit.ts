import type { MiddlewareHandler } from 'hono';
import { getMaxBodySize } from '../config/limits.js';

function payloadTooLarge(maxSize: number) {
  return {
    error: 'Payload Too Large',
    message: `Request body exceeds the maximum size of ${maxSize} bytes`,
  };
}

export function createBodySizeLimit(customMaxSize?: number): MiddlewareHandler {
  const maxSize = customMaxSize ?? getMaxBodySize();

  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || !c.req.raw.body) {
      await next();
      return;
    }

    const contentLength = c.req.header('content-length');
    const transferEncoding = c.req.header('transfer-encoding');

    if (contentLength !== undefined && transferEncoding === undefined) {
      const length = Number(contentLength);
      if (!isNaN(length) && length > maxSize) {
        return c.json(payloadTooLarge(maxSize), 413);
      }
      await next();
      return;
    }

    const reader = c.req.raw.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        size += value.byteLength;
        if (size > maxSize) {
          await reader.cancel().catch(() => {});
          return c.json(payloadTooLarge(maxSize), 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }

    c.req.raw = new Request(c.req.url, {
      method: c.req.method,
      headers: new Headers(c.req.raw.headers),
      ...(chunks.length > 0
        ? {
            body: new ReadableStream<Uint8Array>({
              start(controller) {
                for (const chunk of chunks) controller.enqueue(chunk);
                controller.close();
              },
            }),
            duplex: 'half' as const,
          }
        : {}),
    } as RequestInit);

    await next();
  };
}
