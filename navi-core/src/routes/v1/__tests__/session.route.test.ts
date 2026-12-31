import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSessionRoute } from '../session.route.js';
import { randomUUID } from 'node:crypto';
import type { SessionRepository } from '../../../db/repositories/session.repository.js';
import type { MessageRepository } from '../../../db/repositories/message.repository.js';
import { DrizzleSessionRepository } from '../../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../../db/repositories/message.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import { buildMessage, buildSession, buildToolApproval } from '../../../test/factories.js';
import { SessionRunManager } from '../../../chat/session-run-manager.js';
import type { ApprovalRepository } from '../../../db/repositories/approval.repository.js';
import type { ChatService } from '../../../chat/chat-service.js';

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  marker: string,
): Promise<string> {
  const decoder = new TextDecoder();
  let output = '';
  while (!output.includes(marker)) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout waiting for ${marker}`)), 2000);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (read.done) break;
    output += decoder.decode(read.value, { stream: true });
  }
  return output;
}

describe('createSessionRoute', () => {
  let sessionRepo: SessionRepository;
  let messageRepo: MessageRepository;
  let app: ReturnType<typeof createSessionRoute>;

  beforeEach(() => {
    sessionRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    };
    messageRepo = {
      create: vi.fn(),
      listBySession: vi.fn(),
      listBySessionChronological: vi.fn(),
      listAllBySessionChronological: vi.fn(),
    };
    app = createSessionRoute(sessionRepo, messageRepo);
  });

  it('GET /sessions returns session list', async () => {
    vi.mocked(sessionRepo.list).mockResolvedValue([]);
    const res = await app.request('/sessions');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual([]);
  });

  it('POST /sessions creates a session', async () => {
    const fakeSession = {
      id: randomUUID(),
      title: 'New chat',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    vi.mocked(sessionRepo.create).mockResolvedValue(fakeSession);

    const res = await app.request('/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New chat' }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBe(fakeSession.id);
    expect(body.title).toBe('New chat');
  });

  it('POST /sessions creates session with default title', async () => {
    const fakeSession = {
      id: randomUUID(),
      title: 'Nueva conversación',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    vi.mocked(sessionRepo.create).mockResolvedValue(fakeSession);

    const res = await app.request('/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.title).toBe('Nueva conversación');
  });

  it('GET /sessions/:id returns session with messages', async () => {
    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue({
      id: sessionId,
      title: 'Test',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(messageRepo.listBySessionChronological).mockResolvedValue([]);

    const res = await app.request(`/sessions/${sessionId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.session.id).toBe(sessionId);
    expect(body.messages).toEqual([]);
  });

  it('GET /sessions/:id returns 404 for missing session', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    const res = await app.request(`/sessions/${randomUUID()}`);
    expect(res.status).toBe(404);
  });

  it('PATCH /sessions/:id updates session title', async () => {
    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue({
      id: sessionId,
      title: 'Old',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(sessionRepo.getById).mockResolvedValueOnce({
      id: sessionId,
      title: 'Updated',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await app.request(`/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated' }),
    });
    expect(res.status).toBe(200);
  });

  it('DELETE /sessions/:id deletes session', async () => {
    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue({
      id: sessionId,
      title: 'Test',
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await app.request(`/sessions/${sessionId}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
  });

  it('DELETE /sessions/:id returns 404 for missing session', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    const res = await app.request(`/sessions/${randomUUID()}`, { method: 'DELETE' });
    expect(res.status).toBe(404);
  });
});

describe('createSessionRoute run state, events and stream', () => {
  let sessionRepo: SessionRepository;
  let messageRepo: MessageRepository;
  let approvalRepo: ApprovalRepository;
  let runManager: SessionRunManager;
  let app: ReturnType<typeof createSessionRoute>;

  function fakeSession(id: string, title = 'Test') {
    return {
      id,
      title,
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  beforeEach(() => {
    sessionRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    };
    messageRepo = {
      create: vi.fn(),
      listBySession: vi.fn(),
      listBySessionChronological: vi.fn().mockResolvedValue([]),
      listAllBySessionChronological: vi.fn(),
    };
    approvalRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      listPendingBySession: vi.fn().mockResolvedValue([]),
      updateStatus: vi.fn(),
    };
    runManager = new SessionRunManager();
    app = createSessionRoute(sessionRepo, messageRepo, {
      runManager,
      approvalRepository: approvalRepo,
    });
  });

  it('GET /sessions enriches runState, statusMessage and pendingApprovalsCount', async () => {
    const activeId = randomUUID();
    const approvalId = randomUUID();
    const idleId = randomUUID();
    vi.mocked(sessionRepo.list).mockResolvedValue([
      fakeSession(activeId, 'Activa'),
      fakeSession(approvalId, 'Aprobación'),
      fakeSession(idleId, 'Inactiva'),
    ]);
    const approval = buildToolApproval(approvalId);
    vi.mocked(approvalRepo.listPendingBySession).mockImplementation(async (id) =>
      id === approvalId ? [approval as never] : [],
    );

    runManager.startRun(activeId);
    runManager.emitFrame(activeId, 'status', {
      phase: 'tool',
      message: 'Ejecutando herramienta...',
    });

    const res = await app.request('/sessions');
    expect(res.status).toBe(200);
    const body = await res.json();
    const byId = new Map(body.map((item: { id: string }) => [item.id, item]));
    expect(byId.get(activeId)).toMatchObject({
      runState: 'tool-calling',
      statusMessage: 'Ejecutando herramienta...',
      pendingApprovalsCount: 0,
    });
    expect(byId.get(approvalId)).toMatchObject({
      runState: 'awaiting-approval',
      statusMessage: null,
      pendingApprovalsCount: 1,
    });
    expect(byId.get(idleId)).toMatchObject({
      runState: 'idle',
      statusMessage: null,
      pendingApprovalsCount: 0,
    });
  });

  it('GET /sessions/:id includes the activeRun snapshot or null', async () => {
    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue(fakeSession(sessionId));
    const run = runManager.startRun(sessionId);
    runManager.emitFrame(sessionId, 'message', 'Hola');

    const res = await app.request(`/sessions/${sessionId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.activeRun).toMatchObject({
      runId: run.runId,
      sessionId,
      state: 'thinking',
      accumulatedText: 'Hola',
    });

    runManager.finishRun(sessionId, 'complete', 0);
    const res2 = await app.request(`/sessions/${sessionId}`);
    expect((await res2.json()).activeRun).toBeNull();
  });

  it('GET /sessions/:id/stream returns 404, done when no chatService, or delegates', async () => {
    const missing = await app.request(`/sessions/${randomUUID()}/stream`);
    expect(missing.status).toBe(404);

    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue(fakeSession(sessionId));
    const res = await app.request(`/sessions/${sessionId}/stream`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(await res.text()).toBe('event: done\ndata: {"reason":"complete","pendingCount":0}\n\n');

    const streamActiveRun = vi.fn().mockResolvedValue(
      new Response('data: "vivo"\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    const chatService = { streamActiveRun } as unknown as ChatService;
    const appWithChat = createSessionRoute(sessionRepo, messageRepo, {
      runManager,
      chatService,
    });
    const delegated = await appWithChat.request(`/sessions/${sessionId}/stream`);
    expect(delegated.status).toBe(200);
    expect(streamActiveRun).toHaveBeenCalledWith(sessionId);
    expect(await delegated.text()).toContain('data: "vivo"');
  });

  it('GET /sessions/events streams snapshot and global session-status updates', async () => {
    const sessionId = randomUUID();
    vi.mocked(sessionRepo.list).mockResolvedValue([fakeSession(sessionId)]);
    runManager.startRun(sessionId);

    const res = await app.request('/sessions/events');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(res.headers.get('Cache-Control')).toBe('no-cache, no-transform');
    expect(res.headers.get('Connection')).toBe('keep-alive');

    const reader = res.body!.getReader();
    try {
      const snapshot = await readUntil(reader, 'event: snapshot');
      expect(snapshot).toContain('event: snapshot');
      const snapshotData = JSON.parse(
        snapshot.split('event: snapshot\ndata: ')[1]!.split('\n\n')[0]!,
      ) as Array<Record<string, unknown>>;
      expect(snapshotData).toContainEqual({
        sessionId,
        runState: 'thinking',
        statusMessage: 'Pensando...',
        pendingApprovalsCount: 0,
      });

      runManager.emitFrame(sessionId, 'status', {
        phase: 'tool',
        message: 'Usando herramienta...',
      });
      const update = await readUntil(reader, 'event: session-status');
      expect(update).toContain('event: session-status');
      expect(update).toContain(`"sessionId":"${sessionId}"`);
      expect(update).toContain('"runState":"tool-calling"');
      expect(update).toContain('"statusMessage":"Usando herramienta..."');

      runManager.finishRun(sessionId, 'complete', 0);
      const done = await readUntil(reader, '"runState":"idle"');
      expect(done).toContain('"runState":"idle"');
    } finally {
      await reader.cancel();
    }
  });
});

describe('createSessionRoute with SQLite repository', () => {
  let testDb: TestDb;
  let app: ReturnType<typeof createSessionRoute>;
  let sessionId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    const sessionRepo = new DrizzleSessionRepository(testDb.db);
    const messageRepo = new DrizzleMessageRepository(testDb.db);
    app = createSessionRoute(sessionRepo, messageRepo);

    const session = buildSession();
    await sessionRepo.create(session);
    sessionId = session.id;

    const base = new Date('2026-01-01T00:00:00Z').getTime();
    for (let i = 0; i < 120; i++) {
      await messageRepo.create(
        buildMessage(sessionId, {
          content: `msg-${i}`,
          createdAt: new Date(base + i * 1000),
        }),
      );
    }
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('GET /sessions/:id returns the last 100 messages in chronological order', async () => {
    const res = await app.request(`/sessions/${sessionId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages.map((m: { content: string }) => m.content)).toEqual(
      Array.from({ length: 100 }, (_, i) => `msg-${i + 20}`),
    );
  });

  it('GET /sessions/:id accepts an optional limit query param', async () => {
    const res = await app.request(`/sessions/${sessionId}?limit=10`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages.map((m: { content: string }) => m.content)).toEqual(
      Array.from({ length: 10 }, (_, i) => `msg-${i + 110}`),
    );
  });

  it('GET /sessions/:id rejects an out-of-range limit', async () => {
    const res = await app.request(`/sessions/${sessionId}?limit=0`);
    expect(res.status).toBe(400);
  });
});
