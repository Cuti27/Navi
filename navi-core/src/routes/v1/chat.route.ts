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

  return app;
}
