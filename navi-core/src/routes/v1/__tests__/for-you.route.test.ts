import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createForYouRoute } from '../for-you.route.js';
import { DrizzleSessionRepository } from '../../../db/repositories/session.repository.js';
import { DrizzleApprovalRepository } from '../../../db/repositories/approval.repository.js';
import { DrizzleUserQuestionRepository } from '../../../db/repositories/user-question.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import type { NewUserQuestion, Session } from '../../../db/schema.js';
import { buildSession, buildToolApproval } from '../../../test/factories.js';

function buildQuestion(
  sessionId: string,
  overrides: Partial<NewUserQuestion> = {},
): NewUserQuestion {
  return {
    id: randomUUID(),
    sessionId,
    title: '¿Qué opción prefieres?',
    prompt: 'Elige una opción',
    options: [
      { id: 'a', label: 'Opción A' },
      { id: 'b', label: 'Opción B' },
    ],
    allowFreeText: true,
    requiresTap: false,
    status: 'open',
    ...overrides,
  };
}

async function jsonRequest(
  app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> },
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return await app.request(path, {
    ...init,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('createForYouRoute with SQLite', () => {
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let approvalRepo: DrizzleApprovalRepository;
  let questionRepo: DrizzleUserQuestionRepository;
  let app: ReturnType<typeof createForYouRoute>;

  async function createSession(overrides: Partial<Session> = {}) {
    return sessionRepo.create(buildSession(overrides));
  }

  beforeEach(() => {
    testDb = createTestDb();
    sessionRepo = new DrizzleSessionRepository(testDb.db);
    approvalRepo = new DrizzleApprovalRepository(testDb.db);
    questionRepo = new DrizzleUserQuestionRepository(testDb.db);
    app = createForYouRoute({
      sessionRepository: sessionRepo,
      approvalRepository: approvalRepo,
      userQuestionRepository: questionRepo,
    });
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('GET /for-you aggregates approvals, questions with sessionTitle and unread sessions', async () => {
    const s1 = await createSession({
      title: 'Sesión Uno',
      lastAssistantMessageAt: new Date('2026-01-01T12:00:00Z'),
    });
    const s2 = await createSession({
      title: 'Sesión Dos',
      lastAssistantMessageAt: new Date('2026-01-01T11:00:00Z'),
      lastReadAt: new Date('2026-01-01T12:00:00Z'),
    });
    const s3 = await createSession({
      title: 'Sesión Tres',
      lastAssistantMessageAt: new Date('2026-01-01T13:00:00Z'),
      lastReadAt: new Date('2026-01-01T12:00:00Z'),
    });
    await createSession({ title: 'Sesión Cuatro' });

    await approvalRepo.create(buildToolApproval(s1.id, { status: 'pending' }));
    await approvalRepo.create(buildToolApproval(s2.id, { status: 'pending' }));
    await approvalRepo.create(buildToolApproval(s1.id, { status: 'approved' }));

    const q1 = buildQuestion(s1.id, { title: 'Pregunta Uno' });
    const q2 = buildQuestion(s2.id, { title: 'Pregunta Dos' });
    const qAnswered = buildQuestion(s1.id, { status: 'answered', title: 'Respondida' });
    await questionRepo.create(q1);
    await questionRepo.create(q2);
    await questionRepo.create(qAnswered);

    const res = await app.request('/for-you');
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.approvals).toHaveLength(2);
    expect(body.approvals.map((a: { sessionTitle: string }) => a.sessionTitle).toSorted()).toEqual(
      ['Sesión Dos', 'Sesión Uno'].toSorted(),
    );

    expect(body.questions).toHaveLength(2);
    const questionTitles = new Map(
      body.questions.map((q: { id: string; sessionTitle: string }) => [q.id, q.sessionTitle]),
    );
    expect(questionTitles.get(q1.id)).toBe('Sesión Uno');
    expect(questionTitles.get(q2.id)).toBe('Sesión Dos');

    expect(body.unreadSessions.map((s: { id: string }) => s.id)).toEqual([s3.id, s1.id]);
    expect(body.counts).toEqual({
      approvals: 2,
      questions: 2,
      unreadSessions: 2,
      total: 6,
    });
  });

  it('GET /sessions/:id/questions lists and filters questions and returns 404', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const open = buildQuestion(s1.id, { status: 'open' });
    const answered = buildQuestion(s1.id, { status: 'answered' });
    const dismissed = buildQuestion(s1.id, { status: 'dismissed' });
    await questionRepo.create(open);
    await questionRepo.create(answered);
    await questionRepo.create(dismissed);

    const allRes = await app.request(`/sessions/${s1.id}/questions`);
    expect(allRes.status).toBe(200);
    expect((await allRes.json()) as unknown[]).toHaveLength(3);

    const openRes = await app.request(`/sessions/${s1.id}/questions?status=open`);
    expect(openRes.status).toBe(200);
    const openBody = await openRes.json();
    expect(openBody).toHaveLength(1);
    expect(openBody[0].id).toBe(open.id);

    const answeredRes = await app.request(`/sessions/${s1.id}/questions?status=answered`);
    expect(answeredRes.status).toBe(200);
    expect(((await answeredRes.json()) as unknown[]).length).toBe(1);

    const invalidStatus = await app.request(`/sessions/${s1.id}/questions?status=bogus`);
    expect(invalidStatus.status).toBe(400);

    const missing = await app.request(`/sessions/${randomUUID()}/questions`);
    expect(missing.status).toBe(404);
  });

  it('POST /questions/:id/answer answers with option and free text and calls callback', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const question = buildQuestion(s1.id, { title: 'Elige' });
    await questionRepo.create(question);

    const onQuestionAnswered = vi.fn().mockResolvedValue(undefined);
    const appWithCallback = createForYouRoute({
      sessionRepository: sessionRepo,
      approvalRepository: approvalRepo,
      userQuestionRepository: questionRepo,
      onQuestionAnswered,
    });

    const res = await jsonRequest(appWithCallback, `/questions/${question.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'a', answerText: '  texto extra  ' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.question).toMatchObject({
      id: question.id,
      status: 'answered',
      selectedOptionId: 'a',
      answerText: 'texto extra',
    });
    expect(body.formattedReply).toBe('Respuesta a "Elige": Opción A — texto extra');
    expect(body.continued).toBe(true);
    expect(onQuestionAnswered).toHaveBeenCalledWith({
      sessionId: s1.id,
      question: expect.objectContaining({ id: question.id, status: 'answered' }),
      formattedReply: 'Respuesta a "Elige": Opción A — texto extra',
    });
  });

  it('POST /questions/:id/answer works without callback and with free text only', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const qOption = buildQuestion(s1.id, { title: 'Opción' });
    const qText = buildQuestion(s1.id, { title: 'Texto' });
    await questionRepo.create(qOption);
    await questionRepo.create(qText);

    const resOption = await jsonRequest(app, `/questions/${qOption.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'b' }),
    });
    expect(resOption.status).toBe(200);
    const bodyOption = await resOption.json();
    expect(bodyOption.formattedReply).toBe('Respuesta a "Opción": Opción B');
    expect(bodyOption.continued).toBe(false);

    const resText = await jsonRequest(app, `/questions/${qText.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answerText: 'solo texto' }),
    });
    expect(resText.status).toBe(200);
    const bodyText = await resText.json();
    expect(bodyText.formattedReply).toBe('Respuesta a "Texto": solo texto');
    expect(bodyText.continued).toBe(false);
  });

  it('POST /questions/:id/answer reflects callback returning false or throwing', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const qFalse = buildQuestion(s1.id, { title: 'Falso' });
    const qThrow = buildQuestion(s1.id, { title: 'Error' });
    await questionRepo.create(qFalse);
    await questionRepo.create(qThrow);

    const onFalse = vi.fn().mockResolvedValue(false);
    const appFalse = createForYouRoute({
      sessionRepository: sessionRepo,
      approvalRepository: approvalRepo,
      userQuestionRepository: questionRepo,
      onQuestionAnswered: onFalse,
    });
    const resFalse = await jsonRequest(appFalse, `/questions/${qFalse.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'a' }),
    });
    expect(resFalse.status).toBe(200);
    expect((await resFalse.json()).continued).toBe(false);

    const onThrow = vi.fn().mockRejectedValue(new Error('boom'));
    const appThrow = createForYouRoute({
      sessionRepository: sessionRepo,
      approvalRepository: approvalRepo,
      userQuestionRepository: questionRepo,
      onQuestionAnswered: onThrow,
    });
    const resThrow = await jsonRequest(appThrow, `/questions/${qThrow.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'a' }),
    });
    expect(resThrow.status).toBe(200);
    const bodyThrow = await resThrow.json();
    expect(bodyThrow.continued).toBe(false);
    expect(bodyThrow.question.status).toBe('answered');
  });

  it('POST /questions/:id/answer skips callback when continueInBackground is false', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const question = buildQuestion(s1.id);
    await questionRepo.create(question);
    const onQuestionAnswered = vi.fn().mockResolvedValue(true);
    const appWithCallback = createForYouRoute({
      sessionRepository: sessionRepo,
      approvalRepository: approvalRepo,
      userQuestionRepository: questionRepo,
      onQuestionAnswered,
    });

    const res = await jsonRequest(appWithCallback, `/questions/${question.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'a', continueInBackground: false }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).continued).toBe(false);
    expect(onQuestionAnswered).not.toHaveBeenCalled();
  });

  it('POST /questions/:id/answer validates requiresTap, allowFreeText, option and empty answers', async () => {
    const s1 = await createSession({ title: 'Sesión' });
    const qTap = buildQuestion(s1.id, { requiresTap: true, allowFreeText: true });
    const qNoText = buildQuestion(s1.id, { requiresTap: false, allowFreeText: false });
    const qFree = buildQuestion(s1.id, { requiresTap: false, allowFreeText: true });
    await questionRepo.create(qTap);
    await questionRepo.create(qNoText);
    await questionRepo.create(qFree);

    const tapRes = await jsonRequest(app, `/questions/${qTap.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answerText: 'texto' }),
    });
    expect(tapRes.status).toBe(400);

    const noTextRes = await jsonRequest(app, `/questions/${qNoText.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answerText: 'texto' }),
    });
    expect(noTextRes.status).toBe(400);

    const invalidOptionRes = await jsonRequest(app, `/questions/${qFree.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'missing' }),
    });
    expect(invalidOptionRes.status).toBe(400);

    const emptyRes = await jsonRequest(app, `/questions/${qFree.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answerText: '   ' }),
    });
    expect(emptyRes.status).toBe(400);

    expect((await questionRepo.getById(qFree.id))?.status).toBe('open');
  });

  it('POST /questions/:id/answer returns 404 and 409 on double answer', async () => {
    const missing = await jsonRequest(app, `/questions/${randomUUID()}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answerText: 'hola' }),
    });
    expect(missing.status).toBe(404);

    const s1 = await createSession({ title: 'Sesión' });
    const question = buildQuestion(s1.id);
    await questionRepo.create(question);

    const first = await jsonRequest(app, `/questions/${question.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'a' }),
    });
    expect(first.status).toBe(200);

    const second = await jsonRequest(app, `/questions/${question.id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId: 'b' }),
    });
    expect(second.status).toBe(409);
  });

  it('POST /questions/:id/dismiss handles 200, 404 and 409', async () => {
    const missing = await jsonRequest(app, `/questions/${randomUUID()}/dismiss`, {
      method: 'POST',
    });
    expect(missing.status).toBe(404);

    const s1 = await createSession({ title: 'Sesión' });
    const question = buildQuestion(s1.id);
    await questionRepo.create(question);

    const first = await jsonRequest(app, `/questions/${question.id}/dismiss`, { method: 'POST' });
    expect(first.status).toBe(200);
    expect((await first.json()).question.status).toBe('dismissed');

    const second = await jsonRequest(app, `/questions/${question.id}/dismiss`, { method: 'POST' });
    expect(second.status).toBe(409);
  });

  it('POST /sessions/:id/mark-read updates lastReadAt without touching updatedAt and clears unread', async () => {
    const missing = await jsonRequest(app, `/sessions/${randomUUID()}/mark-read`, {
      method: 'POST',
    });
    expect(missing.status).toBe(404);

    const updatedAt = new Date('2020-01-01T08:00:00Z');
    const s1 = await createSession({
      title: 'Sin leer',
      lastAssistantMessageAt: new Date('2020-01-01T09:00:00Z'),
      updatedAt,
    });

    const before = await app.request('/for-you');
    const beforeBody = await before.json();
    expect(beforeBody.unreadSessions.some((s: { id: string }) => s.id === s1.id)).toBe(true);

    const res = await jsonRequest(app, `/sessions/${s1.id}/mark-read`, { method: 'POST' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sessionId).toBe(s1.id);
    expect(typeof body.lastReadAt).toBe('string');
    expect(Number.isNaN(new Date(body.lastReadAt).getTime())).toBe(false);

    const stored = await sessionRepo.getById(s1.id);
    expect(stored?.updatedAt.getTime()).toBe(updatedAt.getTime());
    expect(stored?.lastReadAt).toBeInstanceOf(Date);

    const after = await app.request('/for-you');
    const afterBody = await after.json();
    expect(afterBody.unreadSessions).toHaveLength(0);
  });
});
