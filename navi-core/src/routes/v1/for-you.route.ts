import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import type { ApprovalRepository } from '../../db/repositories/approval.repository.js';
import type { UserQuestionRepository } from '../../db/repositories/user-question.repository.js';
import type { UserQuestion } from '../../db/schema.js';

export interface ForYouRouteOptions {
  sessionRepository: SessionRepository;
  approvalRepository: ApprovalRepository;
  userQuestionRepository: UserQuestionRepository;
  onQuestionAnswered?: (payload: {
    sessionId: string;
    question: UserQuestion;
    formattedReply: string;
  }) => Promise<boolean | void>;
}

const ForYouApprovalSchema = z
  .object({
    id: z.string(),
    sessionId: z.string(),
    toolCallId: z.string(),
    toolName: z.string(),
    input: z.unknown(),
    description: z.string().nullable().optional(),
    status: z.enum(['pending', 'approved', 'denied']),
    reason: z.string().nullable().optional(),
    signature: z.string().nullable().optional(),
    decidedAt: z.date().nullable().optional(),
    createdAt: z.date(),
    sessionTitle: z.string(),
  })
  .openapi('ForYouApproval');

const UserQuestionOptionSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    description: z.string().optional(),
  })
  .openapi('UserQuestionOption');

const UserQuestionSchema = z
  .object({
    id: z.string(),
    sessionId: z.string(),
    toolCallId: z.string().nullable().optional(),
    title: z.string(),
    prompt: z.string(),
    options: z.array(UserQuestionOptionSchema),
    recommendedOptionId: z.string().nullable().optional(),
    allowFreeText: z.boolean(),
    requiresTap: z.boolean(),
    status: z.enum(['open', 'answered', 'dismissed', 'withdrawn']),
    selectedOptionId: z.string().nullable().optional(),
    answerText: z.string().nullable().optional(),
    answeredAt: z.date().nullable().optional(),
    createdAt: z.date(),
  })
  .openapi('UserQuestion');

const ForYouQuestionSchema = UserQuestionSchema.extend({
  sessionTitle: z.string(),
}).openapi('ForYouQuestion');

const UnreadSessionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    contextSummary: z.string().nullable().optional(),
    lastCompactedMessageId: z.string().nullable().optional(),
    modelOverride: z.string().nullable().optional(),
    totalInputTokens: z.number(),
    totalOutputTokens: z.number(),
    lastReadAt: z.date().nullable().optional(),
    lastAssistantMessageAt: z.date().nullable().optional(),
    compactionCheckpoint: z.string().nullable().optional(),
    branchParentSessionId: z.string().nullable().optional(),
    branchedFromMessageId: z.string().nullable().optional(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .openapi('UnreadSession');

const ForYouResponseSchema = z
  .object({
    approvals: z.array(ForYouApprovalSchema),
    questions: z.array(ForYouQuestionSchema),
    unreadSessions: z.array(UnreadSessionSchema),
    counts: z.object({
      approvals: z.number(),
      questions: z.number(),
      unreadSessions: z.number(),
      total: z.number(),
    }),
  })
  .openapi('ForYouResponse');

const SessionIdParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .openapi('ForYouSessionParams');

const QuestionIdParamsSchema = z
  .object({
    id: z.string().min(1),
  })
  .openapi('ForYouQuestionParams');

const SessionQuestionsQuerySchema = z
  .object({
    status: z.enum(['open', 'answered', 'dismissed', 'withdrawn']).optional(),
  })
  .openapi('SessionQuestionsQuery');

const AnswerQuestionBodySchema = z
  .object({
    selectedOptionId: z.string().optional(),
    answerText: z.string().optional(),
    continueInBackground: z.boolean().optional(),
  })
  .openapi('AnswerQuestionBody');

const AnswerQuestionResponseSchema = z
  .object({
    question: UserQuestionSchema,
    formattedReply: z.string(),
    continued: z.boolean(),
  })
  .openapi('AnswerQuestionResponse');

const DismissQuestionResponseSchema = z
  .object({
    question: UserQuestionSchema,
  })
  .openapi('DismissQuestionResponse');

const MarkReadResponseSchema = z
  .object({
    sessionId: z.string(),
    lastReadAt: z.string(),
  })
  .openapi('MarkReadResponse');

export function createForYouRoute(options: ForYouRouteOptions) {
  const app = new OpenAPIHono();

  const forYouRoute = createRoute({
    method: 'get',
    path: '/for-you',
    responses: {
      200: {
        description: 'Unified inbox: pending approvals, open questions and unread sessions',
        content: {
          'application/json': {
            schema: ForYouResponseSchema,
          },
        },
      },
    },
  });

  app.openapi(forYouRoute, async (c) => {
    const [sessions, approvals, questions] = await Promise.all([
      options.sessionRepository.list(),
      options.approvalRepository.listAllPending?.() ?? Promise.resolve([]),
      options.userQuestionRepository.listOpen(),
    ]);

    const titleBySessionId = new Map(sessions.map((session) => [session.id, session.title]));
    const enrichedApprovals = approvals.map((approval) => ({
      ...approval,
      sessionTitle: titleBySessionId.get(approval.sessionId) ?? '',
    }));
    const enrichedQuestions = questions.map((question) => ({
      ...question,
      sessionTitle: titleBySessionId.get(question.sessionId) ?? '',
    }));

    const unreadSessions = sessions
      .filter((session) => {
        if (session.lastAssistantMessageAt == null) return false;
        if (!session.lastReadAt) return true;
        return (
          new Date(session.lastAssistantMessageAt).getTime() >
          new Date(session.lastReadAt).getTime()
        );
      })
      .sort(
        (a, b) =>
          new Date(b.lastAssistantMessageAt as Date).getTime() -
          new Date(a.lastAssistantMessageAt as Date).getTime(),
      );

    const counts = {
      approvals: enrichedApprovals.length,
      questions: enrichedQuestions.length,
      unreadSessions: unreadSessions.length,
      total: enrichedApprovals.length + enrichedQuestions.length + unreadSessions.length,
    };

    return c.json(
      {
        approvals: enrichedApprovals,
        questions: enrichedQuestions,
        unreadSessions,
        counts,
      },
      200,
    );
  });

  const sessionQuestionsRoute = createRoute({
    method: 'get',
    path: '/sessions/:id/questions',
    request: {
      params: SessionIdParamsSchema,
      query: SessionQuestionsQuerySchema,
    },
    responses: {
      200: {
        description: 'Questions for a session',
        content: {
          'application/json': {
            schema: z.array(UserQuestionSchema),
          },
        },
      },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(sessionQuestionsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { status } = c.req.valid('query');
    const session = await options.sessionRepository.getById(id);
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    const questions = await options.userQuestionRepository.listBySession(id, status);
    return c.json(questions, 200);
  });

  const answerRoute = createRoute({
    method: 'post',
    path: '/questions/:id/answer',
    request: {
      params: QuestionIdParamsSchema,
      body: {
        content: {
          'application/json': {
            schema: AnswerQuestionBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Question answered',
        content: {
          'application/json': {
            schema: AnswerQuestionResponseSchema,
          },
        },
      },
      400: { description: 'Invalid answer' },
      404: { description: 'Question not found' },
      409: { description: 'Question is no longer open' },
    },
  });

  app.openapi(answerRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const question = await options.userQuestionRepository.getById(id);
    if (!question) {
      return c.json({ error: 'Question not found' }, 404);
    }
    if (question.status !== 'open') {
      return c.json({ error: `Question ${id} is already ${question.status}` }, 409);
    }

    const selectedOptionId = body.selectedOptionId;
    const trimmedAnswerText = body.answerText?.trim() ?? '';

    if (question.requiresTap && !selectedOptionId) {
      return c.json({ error: 'Esta pregunta requiere seleccionar una opción táctil.' }, 400);
    }
    if (!question.allowFreeText && !selectedOptionId) {
      return c.json({ error: 'Esta pregunta no permite respuesta de texto libre.' }, 400);
    }
    const selectedOption = selectedOptionId
      ? question.options.find((option) => option.id === selectedOptionId)
      : undefined;
    if (selectedOptionId && !selectedOption) {
      return c.json({ error: `Opción inválida: ${selectedOptionId}` }, 400);
    }
    if (!selectedOptionId && !trimmedAnswerText) {
      return c.json({ error: 'La respuesta no puede estar vacía.' }, 400);
    }

    let answered: UserQuestion;
    try {
      answered = await options.userQuestionRepository.answer(id, {
        selectedOptionId: selectedOptionId ?? null,
        answerText: trimmedAnswerText.length > 0 ? trimmedAnswerText : null,
      });
    } catch (err) {
      const existing = await options.userQuestionRepository.getById(id);
      if (!existing) {
        return c.json({ error: 'Question not found' }, 404);
      }
      if (existing.status !== 'open') {
        return c.json({ error: `Question ${id} is already ${existing.status}` }, 409);
      }
      throw err;
    }

    let formattedReply: string;
    if (selectedOption && trimmedAnswerText.length > 0) {
      formattedReply = `Respuesta a "${question.title}": ${selectedOption.label} — ${trimmedAnswerText}`;
    } else if (selectedOption) {
      formattedReply = `Respuesta a "${question.title}": ${selectedOption.label}`;
    } else {
      formattedReply = `Respuesta a "${question.title}": ${trimmedAnswerText}`;
    }

    let continued = false;
    if (body.continueInBackground !== false && options.onQuestionAnswered) {
      try {
        const result = await options.onQuestionAnswered({
          sessionId: question.sessionId,
          question: answered,
          formattedReply,
        });
        continued = result !== false;
      } catch {
        continued = false;
      }
    }

    return c.json({ question: answered, formattedReply, continued }, 200);
  });

  const dismissRoute = createRoute({
    method: 'post',
    path: '/questions/:id/dismiss',
    request: {
      params: QuestionIdParamsSchema,
    },
    responses: {
      200: {
        description: 'Question dismissed',
        content: {
          'application/json': {
            schema: DismissQuestionResponseSchema,
          },
        },
      },
      404: { description: 'Question not found' },
      409: { description: 'Question is no longer open' },
    },
  });

  app.openapi(dismissRoute, async (c) => {
    const { id } = c.req.valid('param');
    const question = await options.userQuestionRepository.getById(id);
    if (!question) {
      return c.json({ error: 'Question not found' }, 404);
    }
    if (question.status !== 'open') {
      return c.json({ error: `Question ${id} is already ${question.status}` }, 409);
    }

    let dismissed: UserQuestion;
    try {
      dismissed = await options.userQuestionRepository.dismiss(id);
    } catch (err) {
      const existing = await options.userQuestionRepository.getById(id);
      if (!existing) {
        return c.json({ error: 'Question not found' }, 404);
      }
      if (existing.status !== 'open') {
        return c.json({ error: `Question ${id} is already ${existing.status}` }, 409);
      }
      throw err;
    }

    return c.json({ question: dismissed }, 200);
  });

  const markReadRoute = createRoute({
    method: 'post',
    path: '/sessions/:id/mark-read',
    request: {
      params: SessionIdParamsSchema,
    },
    responses: {
      200: {
        description: 'Session marked as read',
        content: {
          'application/json': {
            schema: MarkReadResponseSchema,
          },
        },
      },
      404: { description: 'Session not found' },
    },
  });

  app.openapi(markReadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const session = await options.sessionRepository.getById(id);
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    const now = new Date();
    await options.sessionRepository.markRead(id, now);
    return c.json({ sessionId: id, lastReadAt: now.toISOString() }, 200);
  });

  return app;
}
