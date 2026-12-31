import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { ChatService } from '../../chat/chat-service.js';

const ChatRequestSchema = z
  .object({
    sessionId: z.string().uuid('sessionId is required'),
    message: z.string().default(''),
    cancelPendingApprovals: z.boolean().optional().openapi('CancelPendingApprovals'),
    attachmentIds: z.array(z.string().uuid()).max(5).optional(),
  })
  .openapi('ChatRequest');

const ChatResponseSchema = z.string().openapi('ChatResponse');

const ChatSessionParamsSchema = z
  .object({
    sessionId: z.string().uuid(),
  })
  .openapi('ChatSessionParams');

const NotifyOnFinishBodySchema = z
  .object({
    enabled: z.boolean(),
  })
  .openapi('NotifyOnFinishBody');

const QueuedMessageSchema = z
  .object({
    id: z.string(),
    message: z.string(),
    attachmentIds: z.array(z.string()),
    enqueuedAt: z.string(),
  })
  .openapi('QueuedMessage');

const QueueMessageBodySchema = z
  .object({
    message: z.string().default(''),
    attachmentIds: z.array(z.string().uuid()).max(5).optional(),
  })
  .openapi('QueueMessageBody');

const QueueResponseSchema = z
  .object({
    items: z.array(QueuedMessageSchema),
    count: z.number(),
  })
  .openapi('QueueResponse');

const QueueItemParamsSchema = z
  .object({
    sessionId: z.string().uuid(),
    queueId: z.string().min(1),
  })
  .openapi('QueueItemParams');

export function createChatRoute(chatService: ChatService) {
  const app = new OpenAPIHono();

  const route = createRoute({
    method: 'post',
    path: '/chat',
    request: {
      body: {
        content: {
          'application/json': {
            schema: ChatRequestSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Streaming text response (SSE)',
        content: {
          'text/plain': {
            schema: ChatResponseSchema,
          },
        },
      },
      400: {
        description: 'Message or attachmentIds is required',
      },
      404: {
        description: 'Session not found',
      },
      409: {
        description: 'Session already has an active response',
      },
    },
  });

  app.openapi(route, async (c) => {
    const { sessionId, message, cancelPendingApprovals, attachmentIds } = c.req.valid('json');
    if (!message.trim() && (!attachmentIds || attachmentIds.length === 0)) {
      return c.json({ error: 'Message or attachmentIds is required' }, 400);
    }
    // The streaming response is a plain Response, which does not match the
    // strict TypedResponse expected by OpenAPIHono. Casting is safe here
    // because the route schema documents the SSE text/plain contract.
    return chatService.streamResponse(
      sessionId,
      message,
      cancelPendingApprovals,
      attachmentIds,
    ) as any;
  });

  const cancelRoute = createRoute({
    method: 'post',
    path: '/chat/:sessionId/cancel',
    request: { params: ChatSessionParamsSchema },
    responses: {
      200: {
        description: 'Cancel an active run',
        content: {
          'application/json': {
            schema: z.object({ cancelled: z.boolean() }).openapi('CancelRunResponse'),
          },
        },
      },
    },
  });

  app.openapi(cancelRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    return c.json({ cancelled: chatService.cancelSessionRun(sessionId) });
  });

  const notifyRoute = createRoute({
    method: 'post',
    path: '/chat/:sessionId/notify-on-finish',
    request: {
      params: ChatSessionParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: NotifyOnFinishBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Notify-on-finish preference updated',
        content: {
          'application/json': {
            schema: z
              .object({ active: z.boolean(), notifyOnFinish: z.boolean() })
              .openapi('NotifyOnFinishResponse'),
          },
        },
      },
    },
  });

  app.openapi(notifyRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    const { enabled } = c.req.valid('json');
    return c.json(chatService.setSessionNotifyOnFinish(sessionId, enabled));
  });

  const getQueueRoute = createRoute({
    method: 'get',
    path: '/chat/:sessionId/queue',
    request: { params: ChatSessionParamsSchema },
    responses: {
      200: {
        description: 'Queued messages for the active run',
        content: {
          'application/json': {
            schema: QueueResponseSchema,
          },
        },
      },
    },
  });

  app.openapi(getQueueRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    const items = chatService.getQueuedMessages(sessionId);
    return c.json({ items, count: items.length });
  });

  const enqueueRoute = createRoute({
    method: 'post',
    path: '/chat/:sessionId/queue',
    request: {
      params: ChatSessionParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: QueueMessageBodySchema,
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Message queued',
        content: {
          'application/json': {
            schema: z
              .object({ item: QueuedMessageSchema, count: z.number() })
              .openapi('EnqueueMessageResponse'),
          },
        },
      },
      400: { description: 'Message or attachmentIds is required' },
      403: { description: 'Attachment belongs to another session' },
      404: { description: 'Session or attachment not found' },
      409: { description: 'Session has no active run' },
      429: { description: 'Queue is full' },
    },
  });

  app.openapi(enqueueRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    const { message, attachmentIds } = c.req.valid('json');
    if (!message.trim() && (!attachmentIds || attachmentIds.length === 0)) {
      return c.json({ error: 'Message or attachmentIds is required' }, 400);
    }
    const result = await chatService.enqueueMessage(sessionId, message, attachmentIds);
    if (result.status === 202) {
      return c.json({ item: result.item, count: result.count }, 202);
    }
    return c.json({ error: result.error }, result.status);
  });

  const redirectRoute = createRoute({
    method: 'post',
    path: '/chat/:sessionId/redirect',
    request: {
      params: ChatSessionParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: QueueMessageBodySchema,
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Active run redirected',
        content: {
          'application/json': {
            schema: z.object({ item: QueuedMessageSchema }).openapi('RedirectRunResponse'),
          },
        },
      },
      400: { description: 'Message or attachmentIds is required' },
      403: { description: 'Attachment belongs to another session' },
      404: { description: 'Session or attachment not found' },
      409: { description: 'Session has no active run' },
    },
  });

  app.openapi(redirectRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    const { message, attachmentIds } = c.req.valid('json');
    if (!message.trim() && (!attachmentIds || attachmentIds.length === 0)) {
      return c.json({ error: 'Message or attachmentIds is required' }, 400);
    }
    const result = await chatService.redirectActiveRun(sessionId, message, attachmentIds);
    if (result.status === 202) {
      return c.json({ item: result.item }, 202);
    }
    return c.json({ error: result.error }, result.status);
  });

  const clearQueueRoute = createRoute({
    method: 'delete',
    path: '/chat/:sessionId/queue',
    request: { params: ChatSessionParamsSchema },
    responses: {
      200: {
        description: 'Queue cleared',
        content: {
          'application/json': {
            schema: z.object({ cleared: z.number() }).openapi('ClearQueueResponse'),
          },
        },
      },
    },
  });

  app.openapi(clearQueueRoute, async (c) => {
    const { sessionId } = c.req.valid('param');
    return c.json({ cleared: chatService.clearQueuedMessages(sessionId) });
  });

  const removeQueueItemRoute = createRoute({
    method: 'delete',
    path: '/chat/:sessionId/queue/:queueId',
    request: { params: QueueItemParamsSchema },
    responses: {
      200: {
        description: 'Queued message removed',
        content: {
          'application/json': {
            schema: z.object({ removed: z.literal(true) }).openapi('RemoveQueueItemResponse'),
          },
        },
      },
      404: {
        description: 'Queued message not found',
        content: {
          'application/json': {
            schema: z.object({ error: z.string() }).openapi('QueueItemNotFoundResponse'),
          },
        },
      },
    },
  });

  app.openapi(removeQueueItemRoute, async (c) => {
    const { sessionId, queueId } = c.req.valid('param');
    const removed = chatService.removeQueuedMessage(sessionId, queueId);
    if (!removed) {
      return c.json({ error: 'Queued message not found' }, 404);
    }
    return c.json({ removed: true }, 200);
  });

  return app;
}
