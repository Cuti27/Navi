import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRewindRoute } from '../rewind.route.js';
import { RewindError, RewindService } from '../../../chat/rewind-service.js';
import { DrizzleSessionRepository } from '../../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../../db/repositories/message.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import { buildMessage, buildSession } from '../../../test/factories.js';

function fakeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    title: 'Conversación (rama)',
    contextSummary: null,
    lastCompactedMessageId: null,
    modelOverride: null,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    lastReadAt: null,
    lastAssistantMessageAt: null,
    compactionCheckpoint: null,
    branchParentSessionId: null,
    branchedFromMessageId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('createRewindRoute', () => {
  let rewind: ReturnType<typeof vi.fn>;
  let app: ReturnType<typeof createRewindRoute>;

  beforeEach(() => {
    rewind = vi.fn();
    const service = { rewind } as unknown as RewindService;
    app = createRewindRoute(service);
  });

  it('POST /sessions/:id/rewind returns 201 with the branch result', async () => {
    const parentId = randomUUID();
    const messageId = randomUUID();
    const session = fakeSession({
      branchParentSessionId: parentId,
      branchedFromMessageId: messageId,
    });
    rewind.mockResolvedValue({
      session,
      draftText: 'Mensaje a reenviar',
      copiedCount: 3,
      parentSessionId: parentId,
      branchedFromMessageId: messageId,
    });

    const res = await app.request(`/sessions/${parentId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, title: 'Nueva rama' }),
    });

    expect(res.status).toBe(201);
    expect(rewind).toHaveBeenCalledWith({
      sessionId: parentId,
      messageId,
      title: 'Nueva rama',
    });
    const body = await res.json();
    expect(body).toMatchObject({
      draftText: 'Mensaje a reenviar',
      copiedCount: 3,
      parentSessionId: parentId,
      branchedFromMessageId: messageId,
      session: { id: session.id, title: 'Conversación (rama)' },
    });
  });

  it('POST /sessions/:id/rewind accepts a body without title', async () => {
    const parentId = randomUUID();
    const messageId = randomUUID();
    rewind.mockResolvedValue({
      session: fakeSession(),
      draftText: '',
      copiedCount: 1,
      parentSessionId: parentId,
      branchedFromMessageId: messageId,
    });

    const res = await app.request(`/sessions/${parentId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });

    expect(res.status).toBe(201);
    expect(rewind).toHaveBeenCalledWith({
      sessionId: parentId,
      messageId,
      title: undefined,
    });
  });

  it('returns 404 when the service reports a missing session or message', async () => {
    const parentId = randomUUID();
    const messageId = randomUUID();
    rewind.mockRejectedValue(new RewindError('not_found', 'Mensaje no encontrado'));

    const res = await app.request(`/sessions/${parentId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'not_found' });
  });

  it('returns 400 when the service reports invalid input', async () => {
    const parentId = randomUUID();
    const messageId = randomUUID();
    rewind.mockRejectedValue(new RewindError('invalid_input', 'Título inválido'));

    const res = await app.request(`/sessions/${parentId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'invalid_input' });
  });

  it('returns 400 for invalid params or body before calling the service', async () => {
    const messageId = randomUUID();
    const invalidParam = await app.request('/sessions/not-a-uuid/rewind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });
    expect(invalidParam.status).toBe(400);

    const validId = randomUUID();
    const invalidMessage = await app.request(`/sessions/${validId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: 'not-a-uuid' }),
    });
    expect(invalidMessage.status).toBe(400);

    const tooLongTitle = await app.request(`/sessions/${validId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, title: 'x'.repeat(161) }),
    });
    expect(tooLongTitle.status).toBe(400);
    expect(rewind).not.toHaveBeenCalled();
  });

  it('returns 500 for unexpected errors', async () => {
    const parentId = randomUUID();
    const messageId = randomUUID();
    rewind.mockRejectedValue(new Error('boom'));

    const res = await app.request(`/sessions/${parentId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });
    expect(res.status).toBe(500);
  });
});

describe('createRewindRoute with SQLite and RewindService', () => {
  let testDb: TestDb;
  let app: ReturnType<typeof createRewindRoute>;

  beforeEach(() => {
    testDb = createTestDb();
    const sessionRepository = new DrizzleSessionRepository(testDb.db);
    const messageRepository = new DrizzleMessageRepository(testDb.db);
    app = createRewindRoute(new RewindService({ sessionRepository, messageRepository }));
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('returns 404 for a nonexistent session or a message from another session', async () => {
    const sessionRepository = new DrizzleSessionRepository(testDb.db);
    const messageRepository = new DrizzleMessageRepository(testDb.db);
    const parent = buildSession({ title: 'Padre' });
    const other = buildSession({ title: 'Otra' });
    await sessionRepository.create(parent);
    await sessionRepository.create(other);
    const foreignMessage = await messageRepository.create(
      buildMessage(other.id, { content: 'Ajeno' }),
    );

    const missingSession = await app.request(`/sessions/${randomUUID()}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: foreignMessage.id }),
    });
    expect(missingSession.status).toBe(404);

    const foreign = await app.request(`/sessions/${parent.id}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: foreignMessage.id }),
    });
    expect(foreign.status).toBe(404);
  });
});
