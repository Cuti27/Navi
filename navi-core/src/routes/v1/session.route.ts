import { randomUUID } from 'node:crypto';
import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import type { MessageRepository } from '../../db/repositories/message.repository.js';
import type { ApprovalRepository } from '../../db/repositories/approval.repository.js';
import type { ChatService } from '../../chat/chat-service.js';
import type { SessionRunManager, SessionRunState } from '../../chat/session-run-manager.js';
import { DEFAULT_SESSION_TITLE } from '../../chat/title-generator.js';

export interface SessionRouteOptions {
  runManager?: SessionRunManager;
  approvalRepository?: ApprovalRepository;
  chatService?: ChatService;
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
};

const SessionRunStateSchema = z.enum([
  'idle',
  'thinking',
  'tool-calling',
  'awaiting-approval',
  'error',
]);

const SessionSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    contextSummary: z.string().nullable().optional(),
    createdAt: z.date(),
    updatedAt: z.date(),
    runState: SessionRunStateSchema.optional(),
    statusMessage: z.string().nullable().optional(),
    pendingApprovalsCount: z.number().optional(),
  })
  .openapi('Session');

const CreateSessionBodySchema = z
  .object({
    title: z.string().min(1).optional(),
  })
  .openapi('CreateSessionBody');

const UpdateSessionBodySchema = z
  .object({
    title: z.string().min(1).optional(),
  })
  .openapi('UpdateSessionBody');

const SessionParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .openapi('SessionParams');

const SessionMessagesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).optional(),
  })
  .openapi('SessionMessagesQuery');

const MessageSchema = z
  .object({
    id: z.string().uuid(),
    sessionId: z.string().uuid(),
    role: z.enum(['user', 'assistant', 'system', 'tool']),
    content: z.string(),
    imageUrl: z.string().nullable().optional(),
    toolCalls: z.unknown().optional(),
    parts: z.unknown().optional(),
    createdAt: z.date(),
  })
  .openapi('Message');

export function createSessionRoute(
  sessionRepository: SessionRepository,
  messageRepository: MessageRepository,
  options: SessionRouteOptions = {},
) {
  const app = new OpenAPIHono();
  const { runManager, approvalRepository, chatService } = options;

  const pendingCountFor = async (sessionId: string): Promise<number> => {
    if (!approvalRepository) return 0;
    try {
      const pending = await approvalRepository.listPendingBySession(sessionId);
      return pending.length;
    } catch {
      return 0;
    }
  };

  const listRoute = createRoute({
    method: 'get',
    path: '/sessions',
    responses: {
      200: {
        description: 'List of sessions',
        content: {
          'application/json': {
            schema: z.array(SessionSchema).openapi('SessionsList'),
          },
        },
      },
    },
  });

  app.openapi(listRoute, async (c) => {
    const sessions = await sessionRepository.list();
    const enriched = await Promise.all(
      sessions.map(async (session) => {
        const activeRun = runManager?.getActiveRun(session.id) ?? null;
        const pendingApprovalsCount = await pendingCountFor(session.id);
        const runState: SessionRunState = activeRun
          ? activeRun.state
          : pendingApprovalsCount > 0
            ? 'awaiting-approval'
            : 'idle';
        return {
          ...session,
          runState,
          statusMessage: activeRun?.statusMessage ?? null,
          pendingApprovalsCount,
        };
      }),
    );
    return c.json(enriched);
  });

  // Registered BEFORE GET /sessions/:id so "events" is not captured as an id.
  app.get('/sessions/events', () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const send = (chunk: string) => {
          if (closed || cancelled) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        };

        try {
          const sessions = await sessionRepository.list();
          const items: Array<{
            sessionId: string;
            runState: SessionRunState;
            statusMessage: string | null;
            pendingApprovalsCount: number;
          }> = [];
          for (const session of sessions) {
            const activeRun = runManager?.getActiveRun(session.id) ?? null;
            const pendingApprovalsCount = await pendingCountFor(session.id);
            if (activeRun || pendingApprovalsCount > 0) {
              const runState: SessionRunState = activeRun ? activeRun.state : 'awaiting-approval';
              items.push({
                sessionId: session.id,
                runState,
                statusMessage: activeRun?.statusMessage ?? null,
                pendingApprovalsCount,
              });
            }
          }
          send(`event: snapshot\ndata: ${JSON.stringify(items)}\n\n`);
        } catch {
          send('event: snapshot\ndata: []\n\n');
        }

        const unsubscribe = runManager?.subscribeGlobalEvents((ev) => {
          void (async () => {
            const pendingApprovalsCount = await pendingCountFor(ev.sessionId);
            send(
              `event: session-status\ndata: ${JSON.stringify({
                sessionId: ev.sessionId,
                runState: ev.runState,
                statusMessage: ev.statusMessage,
                pendingApprovalsCount,
              })}\n\n`,
            );
          })();
        });

        const interval = setInterval(() => send(': keepalive\n\n'), 15_000);
        (interval as { unref?: () => void }).unref?.();
        cleanup = () => {
          closed = true;
          clearInterval(interval);
          unsubscribe?.();
        };
        if (cancelled) cleanup();
      },
      cancel() {
        cancelled = true;
        cleanup?.();
      },
    });

    return new Response(stream, { headers: SSE_HEADERS });
  });

  const getRoute = createRoute({
    method: 'get',
    path: '/sessions/:id',
    request: { params: SessionParamsSchema, query: SessionMessagesQuerySchema },
    responses: {
      200: {
        description: 'Session with messages',
        content: {
          'application/json': {
            schema: z
              .object({
                session: SessionSchema,
                messages: z.array(MessageSchema),
                activeRun: z.unknown().nullable().optional(),
              })
              .openapi('SessionWithMessages'),
          },
        },
      },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(getRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { limit } = c.req.valid('query');
    const session = await sessionRepository.getById(id);
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    const messages = await messageRepository.listBySessionChronological(id, limit ?? 100);
    const activeRun = runManager?.getActiveRun(id) ?? null;
    return c.json({ session, messages, activeRun });
  });

  const streamRoute = createRoute({
    method: 'get',
    path: '/sessions/:id/stream',
    request: { params: SessionParamsSchema },
    responses: {
      200: { description: 'Active run stream (SSE)' },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(streamRoute, async (c) => {
    const { id } = c.req.valid('param');
    const session = await sessionRepository.getById(id);
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    if (!chatService) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('event: done\ndata: {"reason":"complete","pendingCount":0}\n\n'),
          );
          controller.close();
        },
      });
      return new Response(stream, { headers: SSE_HEADERS }) as any;
    }
    return (await chatService.streamActiveRun(id)) as any;
  });

  const postRoute = createRoute({
    method: 'post',
    path: '/sessions',
    request: {
      body: {
        content: {
          'application/json': {
            schema: CreateSessionBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Session created',
        content: {
          'application/json': {
            schema: SessionSchema,
          },
        },
      },
    },
  });

  app.openapi(postRoute, async (c) => {
    const { title } = c.req.valid('json');
    const session = await sessionRepository.create({
      id: randomUUID(),
      title: title ?? DEFAULT_SESSION_TITLE,
    });
    return c.json(session, 201);
  });

  const patchRoute = createRoute({
    method: 'patch',
    path: '/sessions/:id',
    request: {
      params: SessionParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: UpdateSessionBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Session updated',
        content: {
          'application/json': {
            schema: SessionSchema,
          },
        },
      },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(patchRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { title } = c.req.valid('json');

    const existing = await sessionRepository.getById(id);
    if (!existing) {
      return c.json({ error: 'Session not found' }, 404);
    }

    await sessionRepository.update(id, { title });
    const session = await sessionRepository.getById(id);
    return c.json(session);
  });

  const deleteRoute = createRoute({
    method: 'delete',
    path: '/sessions/:id',
    request: { params: SessionParamsSchema },
    responses: {
      204: { description: 'Session deleted' },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(deleteRoute, async (c) => {
    const { id } = c.req.valid('param');
    const existing = await sessionRepository.getById(id);
    if (!existing) {
      return c.json({ error: 'Session not found' }, 404);
    }
    await sessionRepository.delete(id);
    return new Response(null, { status: 204 });
  });

  return app;
}
