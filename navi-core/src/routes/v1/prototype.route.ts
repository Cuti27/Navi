import { randomUUID } from 'node:crypto';
import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { PrototypeError, type PrototypeManager } from '../../prototypes/prototype-manager.js';
import type { PreviewTokenService } from '../../preview/preview-token.js';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import { getPreviewMimeType } from '../../preview/preview-server.js';
import { createPrototypeZip } from '../../prototypes/prototype-zip.js';

const PrototypeMetadataSchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    entryFile: z.string(),
    sessionId: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('PrototypeMetadata');

const PrototypeListItemSchema = PrototypeMetadataSchema.extend({
  fileCount: z.number().int().nonnegative(),
  protected: z.boolean(),
  previewUrl: z.string(),
  previewExpiresAt: z.string(),
}).openapi('PrototypeListItem');

const PrototypeSlugParamsSchema = z
  .object({
    slug: z.string(),
  })
  .openapi('PrototypeSlugParams');

const PreviewTokenResponseSchema = z
  .object({
    previewUrl: z.string(),
    expiresAt: z.string(),
  })
  .openapi('PrototypePreviewToken');

const PromoteResponseSchema = z
  .object({
    slug: z.string(),
    projectPath: z.string(),
    promotedAt: z.string(),
  })
  .openapi('PrototypePromoteResponse');

const PrototypePinBodySchema = z
  .object({
    pin: z.string(),
  })
  .openapi('PrototypePinBody');

const PrototypePinStatusSchema = z
  .object({
    slug: z.string(),
    protected: z.boolean(),
  })
  .openapi('PrototypePinStatus');

const PrototypeSessionResponseSchema = z
  .object({
    sessionId: z.string(),
    created: z.boolean(),
  })
  .openapi('PrototypeSessionResponse');

const PrototypeFileQuerySchema = z
  .object({
    path: z.string().min(1),
  })
  .openapi('PrototypeFileQuery');

const PrototypeFileResponseSchema = z
  .object({
    slug: z.string(),
    path: z.string(),
    content: z.string(),
    size: z.number().int().nonnegative(),
    mediaType: z.string(),
  })
  .openapi('PrototypeFileResponse');

const ErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi('PrototypeError');

const errorContent = {
  'application/json': {
    schema: ErrorSchema,
  },
};

function toPrototypeError(err: unknown): PrototypeError {
  if (!(err instanceof PrototypeError)) throw err;
  return err;
}

export function createPrototypeRoute(
  prototypeManager: PrototypeManager,
  previewTokenService: PreviewTokenService,
  options?: { sessionRepository?: SessionRepository },
) {
  const app = new OpenAPIHono();

  const listRoute = createRoute({
    method: 'get',
    path: '/prototypes',
    responses: {
      200: {
        description: 'List of prototypes with freshly signed preview URLs',
        content: {
          'application/json': {
            schema: z.array(PrototypeListItemSchema),
          },
        },
      },
    },
  });

  app.openapi(listRoute, async (c) => {
    const prototypes = await prototypeManager.list();
    const data = prototypes.map((prototype) => {
      const link = previewTokenService.createPreviewLink(prototype.slug);
      return {
        ...prototype,
        previewUrl: link.previewUrl,
        previewExpiresAt: link.expiresAt,
      };
    });
    return c.json(data, 200);
  });

  const previewTokenRoute = createRoute({
    method: 'post',
    path: '/prototypes/:slug/preview-token',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      200: {
        description: 'Signed preview URL for the prototype',
        content: {
          'application/json': {
            schema: PreviewTokenResponseSchema,
          },
        },
      },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
    },
  });

  app.openapi(previewTokenRoute, async (c) => {
    const { slug } = c.req.valid('param');
    try {
      await prototypeManager.get(slug);
      const link = previewTokenService.createPreviewLink(slug);
      return c.json({ previewUrl: link.previewUrl, expiresAt: link.expiresAt }, 200);
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  const promoteRoute = createRoute({
    method: 'post',
    path: '/prototypes/:slug/promote',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      200: {
        description: 'Prototype copied to projects/<slug>',
        content: {
          'application/json': {
            schema: PromoteResponseSchema,
          },
        },
      },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
      409: { description: 'Project already exists', content: errorContent },
    },
  });

  app.openapi(promoteRoute, async (c) => {
    const { slug } = c.req.valid('param');
    try {
      const result = await prototypeManager.promote(slug);
      return c.json(result, 200);
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      if (error.status === 409) return c.json({ error: error.message }, 409);
      return c.json({ error: error.message }, 400);
    }
  });

  const setPinRoute = createRoute({
    method: 'put',
    path: '/prototypes/:slug/pin',
    request: {
      params: PrototypeSlugParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: PrototypePinBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Prototype PIN protection enabled',
        content: {
          'application/json': {
            schema: PrototypePinStatusSchema,
          },
        },
      },
      400: { description: 'Invalid slug or PIN', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
    },
  });

  app.openapi(setPinRoute, async (c) => {
    const { slug } = c.req.valid('param');
    const { pin } = c.req.valid('json');
    try {
      const result = await prototypeManager.setPin(slug, pin);
      return c.json(result, 200);
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  const clearPinRoute = createRoute({
    method: 'delete',
    path: '/prototypes/:slug/pin',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      200: {
        description: 'Prototype PIN protection disabled',
        content: {
          'application/json': {
            schema: PrototypePinStatusSchema,
          },
        },
      },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
    },
  });

  app.openapi(clearPinRoute, async (c) => {
    const { slug } = c.req.valid('param');
    try {
      const result = await prototypeManager.clearPin(slug);
      return c.json(result, 200);
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  const downloadRoute = createRoute({
    method: 'get',
    path: '/prototypes/:slug/download',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      200: {
        description: 'Prototype ZIP archive',
        content: {
          'application/zip': {
            schema: z.any().openapi({ type: 'string', format: 'binary' }),
          },
        },
      },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
    },
  });

  app.openapi(downloadRoute, async (c) => {
    const { slug } = c.req.valid('param');
    try {
      const zip = await createPrototypeZip(prototypeManager, slug);
      return new Response(new Uint8Array(zip), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${slug}.zip"`,
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  const sessionRoute = createRoute({
    method: 'post',
    path: '/prototypes/:slug/session',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      200: {
        description: 'Canonical session for the prototype',
        content: {
          'application/json': {
            schema: PrototypeSessionResponseSchema,
          },
        },
      },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
      503: { description: 'Session repository unavailable', content: errorContent },
    },
  });

  app.openapi(sessionRoute, async (c) => {
    const { slug } = c.req.valid('param');
    if (!options?.sessionRepository) {
      return c.json({ error: 'Session repository no disponible' }, 503);
    }
    try {
      const proto = await prototypeManager.get(slug);
      if (proto.sessionId) {
        const existing = await options.sessionRepository.getById(proto.sessionId);
        if (existing) {
          return c.json({ sessionId: proto.sessionId, created: false }, 200);
        }
      }
      const session = await options.sessionRepository.create({
        id: randomUUID(),
        title: `Prototipo: ${proto.title}`,
      });
      await prototypeManager.setSessionId(slug, session.id);
      return c.json({ sessionId: session.id, created: true }, 200);
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  const fileRoute = createRoute({
    method: 'get',
    path: '/prototypes/:slug/file',
    request: {
      params: PrototypeSlugParamsSchema,
      query: PrototypeFileQuerySchema,
    },
    responses: {
      200: {
        description: 'Prototype source file content',
        content: {
          'application/json': {
            schema: PrototypeFileResponseSchema,
          },
        },
      },
      400: { description: 'Invalid slug or path', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype or file not found', content: errorContent },
      413: { description: 'File too large', content: errorContent },
    },
  });

  app.openapi(fileRoute, async (c) => {
    const { slug } = c.req.valid('param');
    const { path: filePath } = c.req.valid('query');
    try {
      const content = await prototypeManager.readFile(slug, filePath);
      const size = Buffer.byteLength(content, 'utf8');
      return c.json(
        {
          slug,
          path: filePath,
          content,
          size,
          mediaType: getPreviewMimeType(filePath),
        },
        200,
      );
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      if (error.status === 413) return c.json({ error: error.message }, 413);
      return c.json({ error: error.message }, 400);
    }
  });

  const deleteRoute = createRoute({
    method: 'delete',
    path: '/prototypes/:slug',
    request: { params: PrototypeSlugParamsSchema },
    responses: {
      204: { description: 'Prototype deleted' },
      400: { description: 'Invalid slug', content: errorContent },
      403: { description: 'Forbidden', content: errorContent },
      404: { description: 'Prototype not found', content: errorContent },
    },
  });

  app.openapi(deleteRoute, async (c) => {
    const { slug } = c.req.valid('param');
    try {
      await prototypeManager.delete(slug);
      return new Response(null, { status: 204 });
    } catch (err) {
      const error = toPrototypeError(err);
      if (error.status === 403) return c.json({ error: error.message }, 403);
      if (error.status === 404) return c.json({ error: error.message }, 404);
      return c.json({ error: error.message }, 400);
    }
  });

  return app;
}
