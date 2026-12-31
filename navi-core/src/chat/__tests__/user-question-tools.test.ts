import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createUserQuestionTools,
  USER_QUESTION_AUTO_APPROVE_TOOLS,
} from '../user-question-tools.js';
import { DrizzleUserQuestionRepository } from '../../db/repositories/user-question.repository.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { createTestDb } from '../../test/setup.js';
import type { TestDb } from '../../test/setup.js';
import type { DB } from '../../db/client.js';
import { buildSession } from '../../test/factories.js';

type ExecuteFn = (
  input: unknown,
  execOptions?: { toolCallId?: string },
) => Promise<Record<string, unknown>>;

function getExecute(tools: Record<string, unknown>): ExecuteFn {
  return (tools.ask_user as { execute: ExecuteFn }).execute;
}

describe('createUserQuestionTools', () => {
  let testDb: TestDb;
  let db: DB;
  let questionRepo: DrizzleUserQuestionRepository;
  let sessionId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    db = testDb.db;
    questionRepo = new DrizzleUserQuestionRepository(db);
    const sessionRepo = new DrizzleSessionRepository(db);
    const session = await sessionRepo.create(buildSession());
    sessionId = session.id;
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('exposes ask_user as auto-approved', () => {
    expect(USER_QUESTION_AUTO_APPROVE_TOOLS.has('ask_user')).toBe(true);
    const tools = createUserQuestionTools({ sessionId, userQuestionRepository: questionRepo });
    expect(Object.keys(tools)).toEqual(['ask_user']);
    expect(tools.ask_user.execute).toBeTypeOf('function');
  });

  it('creates an open question capturing toolCallId and invokes callback', async () => {
    const onQuestionCreated = vi.fn().mockResolvedValue(undefined);
    const tools = createUserQuestionTools({
      sessionId,
      userQuestionRepository: questionRepo,
      onQuestionCreated,
    });

    const result = await getExecute(tools)(
      {
        title: '¿Continuar?',
        prompt: 'Necesito confirmación para seguir',
        options: [
          { id: 'yes', label: 'Sí' },
          { id: 'no', label: 'No', description: 'Detener' },
        ],
        recommendedOptionId: 'yes',
        allowFreeText: false,
        requiresTap: true,
      },
      { toolCallId: 'tool-call-123' },
    );

    expect(result).toMatchObject({
      status: 'awaiting_user_answer',
      title: '¿Continuar?',
      recommendedOptionId: 'yes',
      allowFreeText: false,
      requiresTap: true,
      instruction:
        'Detente y espera la respuesta del usuario; no vuelvas a llamar a ask_user para esta misma pregunta.',
    });
    expect(typeof result.questionId).toBe('string');

    const stored = await questionRepo.getById(result.questionId as string);
    expect(stored).toBeDefined();
    expect(stored?.toolCallId).toBe('tool-call-123');
    expect(stored?.status).toBe('open');
    expect(stored?.options).toHaveLength(2);
    expect(onQuestionCreated).toHaveBeenCalledWith(stored);
  });

  it('applies defaults when optional fields are omitted', async () => {
    const tools = createUserQuestionTools({ sessionId, userQuestionRepository: questionRepo });
    const result = await getExecute(tools)({
      title: 'Pregunta simple',
      prompt: '¿Qué opinas?',
      options: [],
      allowFreeText: true,
      requiresTap: false,
    });
    expect(result).toMatchObject({
      status: 'awaiting_user_answer',
      allowFreeText: true,
      requiresTap: false,
    });
    const stored = await questionRepo.getById(result.questionId as string);
    expect(stored?.toolCallId).toBeNull();
    expect(stored?.recommendedOptionId).toBeNull();
  });

  it('does not fail when onQuestionCreated throws', async () => {
    const tools = createUserQuestionTools({
      sessionId,
      userQuestionRepository: questionRepo,
      onQuestionCreated: () => {
        throw new Error('callback failure');
      },
    });

    const result = await getExecute(tools)({
      title: 'Pregunta',
      prompt: 'Prompt',
      options: [],
      allowFreeText: true,
      requiresTap: false,
    });
    expect(result.status).toBe('awaiting_user_answer');
  });

  it('rejects duplicate option ids', async () => {
    const tools = createUserQuestionTools({ sessionId, userQuestionRepository: questionRepo });
    const result = await getExecute(tools)({
      title: 'Duplicada',
      prompt: 'Prompt',
      options: [
        { id: 'a', label: 'A' },
        { id: 'a', label: 'B' },
      ],
      allowFreeText: true,
      requiresTap: false,
    });
    expect(typeof result.error).toBe('string');
    expect(await questionRepo.listBySession(sessionId)).toHaveLength(0);
  });

  it('rejects requiresTap with fewer than two options', async () => {
    const tools = createUserQuestionTools({ sessionId, userQuestionRepository: questionRepo });
    const result = await getExecute(tools)({
      title: 'Tap',
      prompt: 'Prompt',
      options: [{ id: 'a', label: 'A' }],
      allowFreeText: false,
      requiresTap: true,
    });
    expect(typeof result.error).toBe('string');
    expect(await questionRepo.listBySession(sessionId)).toHaveLength(0);
  });

  it('rejects an unknown recommendedOptionId', async () => {
    const tools = createUserQuestionTools({ sessionId, userQuestionRepository: questionRepo });
    const result = await getExecute(tools)({
      title: 'Recomendación',
      prompt: 'Prompt',
      options: [{ id: 'a', label: 'A' }],
      recommendedOptionId: 'missing',
      allowFreeText: true,
      requiresTap: false,
    });
    expect(typeof result.error).toBe('string');
    expect(await questionRepo.listBySession(sessionId)).toHaveLength(0);
  });
});
