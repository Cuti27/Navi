import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { RewindError, type RewindService } from '../../chat/rewind-service.js';

const RewindParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .openapi('RewindParams');

const RewindBodySchema = z
  .object({
    messageId: z.string().uuid(),
    title: z.string().min(1).max(160).optional(),
  })
  .openapi('RewindBody');

const RewindSessionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    contextSummary: z.string().nullable().optional(),
    lastCompactedMessageId: z.string().nullable().optional(),
    modelOverride: z.string().nullable().optional(),
    totalInputTokens: z.number().optional(),
    totalOutputTokens: z.number().optional(),
    lastReadAt: z.date().nullable().optional(),
    lastAssistantMessageAt: z.date().nullable().optional(),
    compactionCheckpoint: z.string().nullable().optional(),
    branchParentSessionId: z.string().nullable().optional(),
    branchedFromMessageId: z.string().nullable().optional(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .openapi('RewindSession');

const RewindResponseSchema = z
  .object({
    session: RewindSessionSchema,
    draftText: z.string(),
    copiedCount: z.number(),
    parentSessionId: z.string(),
    branchedFromMessageId: z.string(),
  })
  .openapi('RewindResponse');

export function createRewindRoute(rewindService: RewindService) {
  const app = new OpenAPIHono();

  const rewindRoute = createRoute({
    method: 'post',
    path: '/sessions/:id/rewind',
    request: {
      params: RewindParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: RewindBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Conversation branched from the selected message',
        content: {
          'application/json': {
            schema: RewindResponseSchema,
          },
        },
      },
      400: { description: 'Invalid rewind input' },
      404: { description: 'Session or message not found' },
    },
  });

  app.openapi(rewindRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { messageId, title } = c.req.valid('json');

    try {
      const result = await rewindService.rewind({ sessionId: id, messageId, title });
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof RewindError) {
        return c.json({ error: error.message, code: error.code }, error.status);
      }
      throw error;
    }
  });

  return app;
}
