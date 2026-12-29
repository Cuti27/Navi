import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import type { FileStore } from '../../files/file-store.js';
import type { FileRepository } from '../../db/repositories/file.repository.js';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import { getMaxBodySize } from '../../config/limits.js';

const FileParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .openapi('FileParams');

const SessionIdSchema = z.string().uuid();

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Serves generated file blobs and accepts user image uploads. The global
 * masterAuth middleware (applied in index.ts) protects this route, so no
 * per-route auth is added here.
 */
export function createFileRoute(
  fileStore: FileStore,
  fileRepository: FileRepository,
  sessionRepository?: SessionRepository,
) {
  const app = new OpenAPIHono();
  const maxUploadSize = Math.min(getMaxBodySize(), 10 * 1024 * 1024);

  const getRoute = createRoute({
    method: 'get',
    path: '/files/:id',
    request: { params: FileParamsSchema },
    responses: {
      200: {
        description: 'File content',
        content: {
          '*/*': {
            schema: z.any().openapi({ type: 'string', format: 'binary' }),
          },
        },
      },
      404: { description: 'File not found' },
    },
  });

  app.openapi(getRoute, async (c) => {
    const { id } = c.req.valid('param');
    const file = await fileRepository.getById(id);
    if (!file) {
      return c.json({ error: 'File not found' }, 404);
    }
    let buffer: Buffer;
    try {
      buffer = await fileStore.readFile(id);
    } catch {
      return c.json({ error: 'File not found' }, 404);
    }
    return new Response(new Uint8Array(buffer), {
      headers: {
        'Content-Type': file.mediaType,
        // Private: content is output of the model and the endpoint is
        // token-authenticated, so it must not be cached by shared caches.
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });

  app.post(
    '/files',
    bodyLimit({
      maxSize: maxUploadSize,
      onError: (c) =>
        c.json(
          {
            error: 'Payload Too Large',
            message: `Request body exceeds the maximum size of ${maxUploadSize} bytes`,
          },
          413,
        ),
    }),
    async (c) => {
      let formData: FormData;
      try {
        formData = await c.req.formData();
      } catch {
        return c.json({ error: 'Invalid multipart form data' }, 400);
      }

      const file = formData.get('file');
      if (!file || !(file instanceof File)) {
        return c.json({ error: 'Missing file', message: "El campo 'file' es obligatorio" }, 400);
      }

      const rawSessionId = formData.get('sessionId');
      if (typeof rawSessionId !== 'string' || !SessionIdSchema.safeParse(rawSessionId).success) {
        return c.json(
          { error: 'Invalid sessionId', message: "El campo 'sessionId' debe ser un UUID válido" },
          400,
        );
      }
      const sessionId = rawSessionId;

      if (sessionRepository) {
        const session = await sessionRepository.getById(sessionId);
        if (!session) {
          return c.json({ error: 'Session not found' }, 404);
        }
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.byteLength > maxUploadSize) {
        return c.json(
          {
            error: 'Payload Too Large',
            message: `File exceeds the maximum size of ${maxUploadSize} bytes`,
          },
          413,
        );
      }

      const detectedMime = detectImageMime(buffer);
      if (!detectedMime) {
        return c.json(
          {
            error: 'Unsupported Media Type',
            message: 'Solo se permiten imágenes PNG, JPEG, GIF o WebP',
          },
          415,
        );
      }

      const rawName = basename(file.name).slice(0, 120);
      const safeName = rawName.length > 0 ? rawName : null;

      const id = randomUUID();
      await fileStore.writeFile(sessionId, id, buffer);
      await fileRepository.create({
        id,
        sessionId,
        mediaType: detectedMime,
        fileName: safeName,
        size: buffer.byteLength,
      });

      return c.json(
        {
          id,
          mediaType: detectedMime,
          fileName: safeName,
          size: buffer.byteLength,
          url: `/api/v1/files/${id}`,
        },
        201,
      );
    },
  );

  return app;
}
