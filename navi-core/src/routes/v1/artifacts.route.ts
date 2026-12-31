import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import type { FileRepository } from '../../db/repositories/file.repository.js';

export interface SessionPrototypeArtifact {
  slug: string;
  title: string;
  description: string;
  entryFile: string;
  fileCount: number;
  protected: boolean;
  previewUrl: string;
  previewExpiresAt: string;
  createdAt: string;
  updatedAt: string;
  files?: Array<{ path: string; size: number }>;
}

export interface ArtifactsRouteOptions {
  sessionRepository: SessionRepository;
  fileRepository: FileRepository;
  listSessionPrototypes?: (sessionId: string) => Promise<SessionPrototypeArtifact[]>;
}

const SessionIdParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .openapi('ArtifactsSessionParams');

const SessionFileArtifactSchema = z
  .object({
    id: z.string(),
    sessionId: z.string(),
    mediaType: z.string(),
    fileName: z.string().nullable().optional(),
    size: z.number(),
    createdAt: z.date(),
    url: z.string(),
  })
  .openapi('SessionFileArtifact');

const SessionPrototypeArtifactSchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    entryFile: z.string(),
    fileCount: z.number().int().nonnegative(),
    protected: z.boolean(),
    previewUrl: z.string(),
    previewExpiresAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    files: z
      .array(
        z.object({
          path: z.string(),
          size: z.number().int().nonnegative(),
        }),
      )
      .optional(),
  })
  .openapi('SessionPrototypeArtifact');

const SessionArtifactsResponseSchema = z
  .object({
    sessionId: z.string(),
    files: z.array(SessionFileArtifactSchema),
    prototypes: z.array(SessionPrototypeArtifactSchema),
  })
  .openapi('SessionArtifactsResponse');

export function createArtifactsRoute(options: ArtifactsRouteOptions) {
  const app = new OpenAPIHono();

  const artifactsRoute = createRoute({
    method: 'get',
    path: '/sessions/:id/artifacts',
    request: {
      params: SessionIdParamsSchema,
    },
    responses: {
      200: {
        description: 'Files and prototypes produced by a session',
        content: {
          'application/json': {
            schema: SessionArtifactsResponseSchema,
          },
        },
      },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(artifactsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const session = await options.sessionRepository.getById(id);
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }

    const rawFiles = (await options.fileRepository.listBySession?.(id)) ?? [];
    const files = rawFiles.map((file) => ({
      ...file,
      url: `/api/v1/files/${file.id}`,
    }));
    const prototypes = (await options.listSessionPrototypes?.(id)) ?? [];

    return c.json({ sessionId: id, files, prototypes }, 200);
  });

  return app;
}
