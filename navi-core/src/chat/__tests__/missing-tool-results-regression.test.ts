import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ModelMessage } from 'ai';
import { convertToLanguageModelPrompt, createDefaultDownloadFunction } from 'ai/internal';
import { ChatService } from '../chat-service.js';
import { MISSING_TOOL_RESULT_ERROR, normalizeHistoryWindow } from '../history-window.js';
import { createTestDb, type TestDb } from '../../test/setup.js';
import { buildSession } from '../../test/factories.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import {
  DrizzleMessageRepository,
  type MessageRepository,
} from '../../db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from '../../db/repositories/approval.repository.js';
import { createMockToolExecutor } from '../../test/mocks/mcp-service.mock.js';
import type { AIProvider } from '../../providers/ai-provider.js';
import type { Message, NewMessage } from '../../db/schema.js';

const { mockStreamText } = vi.hoisted(() => ({
  mockStreamText: vi.fn(),
}));

vi.mock('ai', () => ({
  streamText: (...args: unknown[]) => mockStreamText(...args),
  generateText: vi.fn().mockResolvedValue({ text: 'Resumen de prueba.' }),
  isStepCount: () => () => true,
}));

function createAsyncIterable<T>(chunks: T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next: async () => {
          if (i >= chunks.length) return { done: true, value: undefined as T };
          return { value: chunks[i++], done: false };
        },
        return: async () => ({ done: true, value: undefined as T }),
      };
    },
  };
}

async function readSseBody(res: Response): Promise<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let output = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  return output;
}

async function validateWithSdk(messages: ModelMessage[]): Promise<unknown> {
  return await convertToLanguageModelPrompt({
    prompt: { instructions: undefined, messages },
    supportedUrls: {},
    download: createDefaultDownloadFunction(),
  });
}

function createProvider(): AIProvider {
  return {
    name: 'opencode',
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn((id: string) => ({
      'x-opencode-session': id,
      'x-opencode-session-id': id,
    })),
  };
}

function createStopServiceToolExecutor() {
  return createMockToolExecutor({
    getEnabledTools: async () => ({
      stop_service: {
        description: 'Stop service',
        inputSchema: { safeParse: () => ({ success: true }) } as never,
        execute: async () => ({ stopped: true }),
      },
    }),
    isToolReadOnly: () => false,
  });
}

describe('regresión MissingToolResultsError con SQLite real', () => {
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let messageRepo: DrizzleMessageRepository;
  let approvalRepo: DrizzleApprovalRepository;
  let sessionId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    testDb = createTestDb();
    sessionRepo = new DrizzleSessionRepository(testDb.db);
    messageRepo = new DrizzleMessageRepository(testDb.db);
    approvalRepo = new DrizzleApprovalRepository(testDb.db);
    const session = await sessionRepo.create(buildSession({ title: 'Regresión HITL' }));
    sessionId = session.id;
  });

  afterEach(() => {
    testDb.destroy();
  });

  async function seedLongHistory(baseSeconds: number, count = 22): Promise<void> {
    for (let i = 0; i < count; i++) {
      const role = i % 2 === 0 ? 'user' : 'assistant';
      await messageRepo.create({
        id: randomUUID(),
        sessionId,
        role,
        content: `${role} ${i}`,
        createdAt: new Date((baseSeconds + i) * 1000),
      });
    }
  }

  async function seedAssistantToolCall(
    toolCallId: string,
    toolName: string,
    createdAt: Date,
  ): Promise<Message> {
    const parts = [
      {
        type: 'tool-call',
        toolCallId,
        toolName,
        input: { endpointId: 1, serviceId: 'svc-1' },
      },
    ];
    return messageRepo.create({
      id: randomUUID(),
      sessionId,
      role: 'assistant',
      content: '',
      parts: parts as never,
      toolCalls: parts as never,
      createdAt,
    });
  }

  it('aprueba stop_service en una sesión larga y pasa el conversor real del SDK', async () => {
    const baseSeconds = Math.floor(Date.now() / 1000) - 10_000;
    await seedLongHistory(baseSeconds);
    await messageRepo.create({
      id: randomUUID(),
      sessionId,
      role: 'user',
      content: 'Detén el servicio',
      createdAt: new Date((baseSeconds + 22) * 1000),
    });

    const toolCallId = 'call_00_pdOYRz4ppu6dgJhEEkpM4185';
    await seedAssistantToolCall(toolCallId, 'stop_service', new Date((baseSeconds + 23) * 1000));
    const approval = await approvalRepo.create({
      id: randomUUID(),
      sessionId,
      toolCallId,
      toolName: 'stop_service',
      input: { endpointId: 1, serviceId: 'svc-1' } as never,
      description: "Navi quiere ejecutar 'stop_service'",
      status: 'pending',
    });

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Servicio detenido.' }]),
      responseMessages: Promise.resolve([
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Servicio detenido.' }],
        },
      ]),
    });

    const chatService = new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createStopServiceToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
      maxHistoryMessages: 100,
    });

    const res = await chatService.streamApprovalResponse(sessionId, [
      { approvalId: approval.id, approved: true },
    ]);
    expect(res.status).toBe(200);

    const sse = await readSseBody(res);
    expect(sse).toContain('event: tool-result');
    expect(sse).toContain(toolCallId);
    expect(sse).toContain('"toolName":"stop_service"');
    expect(sse).toContain('Servicio detenido.');
    expect(sse).toContain('"reason":"complete"');

    const streamArgs = mockStreamText.mock.calls.at(-1)?.[0] as {
      messages: ModelMessage[];
    };
    expect(streamArgs.messages.some((message) => message.role === 'tool')).toBe(true);
    await expect(validateWithSdk(streamArgs.messages)).resolves.toBeDefined();

    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const toolMessages = history.filter((message) => message.role === 'tool');
    expect(toolMessages).toHaveLength(1);
    const persistedParts = toolMessages[0]?.parts as Array<{
      toolCallId: string;
      output: unknown;
    }>;
    expect(persistedParts[0]?.toolCallId).toBe(toolCallId);
    expect(persistedParts[0]?.output).toEqual({
      type: 'json',
      value: { stopped: true },
    });
  });

  it('repara una ventana cortada artificialmente a partir de filas reales de SQLite', async () => {
    const baseSeconds = Math.floor(Date.now() / 1000) - 10_000;
    await seedLongHistory(baseSeconds);
    await messageRepo.create({
      id: randomUUID(),
      sessionId,
      role: 'user',
      content: 'Detén el servicio',
      createdAt: new Date((baseSeconds + 22) * 1000),
    });

    const toolCallId = 'call_truncated_window';
    const assistantMessage = await seedAssistantToolCall(
      toolCallId,
      'stop_service',
      new Date((baseSeconds + 23) * 1000),
    );
    const toolParts = [
      {
        type: 'tool-result',
        toolCallId,
        toolName: 'stop_service',
        output: { type: 'json', value: { stopped: true } },
      },
    ];
    await messageRepo.create({
      id: randomUUID(),
      sessionId,
      role: 'tool',
      content: JSON.stringify(toolParts),
      parts: toolParts as never,
      createdAt: new Date((baseSeconds + 24) * 1000),
    });

    // Simulates the old sliding window cutting the assistant tool-call in
    // while leaving its tool-result outside the window.
    const truncatedRepo: MessageRepository = {
      create: (input) => messageRepo.create(input),
      listBySession: (id, limit) => messageRepo.listBySession(id, limit),
      listBySessionChronological: async (id) => {
        const all = await messageRepo.listAllBySessionChronological(id);
        const start = all.findIndex((message) => message.id === assistantMessage.id);
        return all.slice(start).filter((message) => message.role !== 'tool');
      },
      listAllBySessionChronological: (id) => messageRepo.listAllBySessionChronological(id),
    };

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'ok' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      ]),
    });

    const chatService = new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createStopServiceToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: truncatedRepo,
      approvalRepository: approvalRepo,
      maxHistoryMessages: 100,
    });

    const res = await chatService.streamResponse(sessionId, 'Continúa');
    expect(res.status).toBe(200);
    await readSseBody(res);

    const streamArgs = mockStreamText.mock.calls.at(-1)?.[0] as {
      messages: ModelMessage[];
    };
    const toolMessage = streamArgs.messages.find((message) => message.role === 'tool');
    expect(toolMessage).toBeDefined();
    expect(JSON.stringify(toolMessage)).toContain(MISSING_TOOL_RESULT_ERROR);
    await expect(validateWithSdk(streamArgs.messages)).resolves.toBeDefined();

    const realHistory = await messageRepo.listAllBySessionChronological(sessionId);
    const sliced = realHistory.slice(
      realHistory.findIndex((message) => message.id === assistantMessage.id),
    );
    const normalized = normalizeHistoryWindow(sliced.filter((message) => message.role !== 'tool'));
    expect(normalized.some((message) => message.role === 'tool')).toBe(true);
    await expect(validateWithSdk(streamArgs.messages)).resolves.toBeDefined();
  });

  it('guarda tool-result tipado al cancelar aprobaciones pendientes', async () => {
    const baseSeconds = Math.floor(Date.now() / 1000) - 10_000;
    const toolCallId = 'call_cancelled';
    await seedAssistantToolCall(toolCallId, 'stop_service', new Date((baseSeconds + 1) * 1000));
    const approval = await approvalRepo.create({
      id: randomUUID(),
      sessionId,
      toolCallId,
      toolName: 'stop_service',
      input: { endpointId: 1, serviceId: 'svc-1' } as never,
      description: "Navi quiere ejecutar 'stop_service'",
      status: 'pending',
    });

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Cancelado.' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Cancelado.' }] },
      ]),
    });

    const chatService = new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createStopServiceToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
      maxHistoryMessages: 100,
    });

    const res = await chatService.streamResponse(sessionId, 'Mejor no lo hagas', true);
    expect(res.status).toBe(200);
    await readSseBody(res);

    const storedApproval = await approvalRepo.getById(approval.id);
    expect(storedApproval?.status).toBe('denied');

    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const toolMessage = history.find((message) => message.role === 'tool');
    expect(toolMessage).toBeDefined();
    const parts = toolMessage?.parts as Array<{
      type: string;
      toolCallId: string;
      output: unknown;
    }>;
    expect(parts[0]?.type).toBe('tool-result');
    expect(parts[0]?.toolCallId).toBe(toolCallId);
    expect(parts[0]?.output).toEqual({
      type: 'json',
      value: { error: 'Usuario canceló la acción' },
    });
  });
});

describe('createSseResponse — orden de persistencia antes de event: done', () => {
  it('persiste responseMessages antes de emitir event: done con aprobaciones pendientes', async () => {
    const sessionId = randomUUID();
    let releaseAssistantPersist: () => void = () => {};
    const assistantPersistGate = new Promise<void>((resolve) => {
      releaseAssistantPersist = resolve;
    });
    let assistantPersisted = false;

    const session = {
      id: sessionId,
      title: 'Race test',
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

    const sessionRepo = {
      create: vi.fn(),
      getById: vi.fn().mockResolvedValue(session),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    };

    const messageRepo = {
      create: vi.fn(async (input: NewMessage) => {
        if (input.role === 'assistant') {
          await assistantPersistGate;
          assistantPersisted = true;
        }
        return {
          id: input.id,
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          imageUrl: input.imageUrl ?? null,
          toolCalls: input.toolCalls ?? null,
          parts: input.parts ?? null,
          createdAt: input.createdAt ?? new Date(),
        } satisfies Message;
      }),
      listBySession: vi.fn().mockResolvedValue([]),
      listBySessionChronological: vi.fn().mockResolvedValue([]),
      listAllBySessionChronological: vi.fn().mockResolvedValue([]),
    };

    const approvalRepo = {
      create: vi.fn().mockResolvedValue({} as never),
      getById: vi.fn().mockResolvedValue(undefined),
      listPendingBySession: vi.fn().mockResolvedValue([]),
      updateStatus: vi.fn(),
    };

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([
        {
          type: 'tool-approval-request',
          approvalId: 'approval-race',
          toolCall: {
            toolCallId: 'call-race',
            toolName: 'test_tool',
            input: { arg: 'value' },
          },
        },
      ]),
      responseMessages: Promise.resolve([
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call-race',
              toolName: 'test_tool',
              input: { arg: 'value' },
            },
          ],
        },
      ]),
    });

    const chatService = new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createMockToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
    });

    const res = await chatService.streamResponse(sessionId, 'Ejecuta herramienta');
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const readUntil = async (marker: string) => {
      while (!received.includes(marker)) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }
    };

    try {
      await readUntil('event: tool-approval-request');
      await vi.waitFor(() => {
        expect(messageRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ role: 'assistant' }),
        );
      });

      const blockedRead = reader.read();
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        blockedRead.then((result) => ({ kind: 'read' as const, result })),
        new Promise<{ kind: 'timeout' }>((resolve) => {
          timeoutHandle = setTimeout(() => resolve({ kind: 'timeout' }), 75);
        }),
      ]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      expect(outcome.kind).toBe('timeout');
      expect(received).not.toContain('event: done');
      expect(assistantPersisted).toBe(false);

      releaseAssistantPersist();

      const next = await blockedRead;
      if (!next.done) received += decoder.decode(next.value, { stream: true });
      await readUntil('event: done');

      expect(received).toContain('event: done');
      expect(received).toContain('"reason":"awaiting-approval"');
      expect(received).toContain('"pendingCount":1');
      expect(assistantPersisted).toBe(true);
    } finally {
      releaseAssistantPersist();
    }
  });

  it('emite event: done aunque responseMessages rechace', async () => {
    const sessionId = randomUUID();
    const session = {
      id: sessionId,
      title: 'Failure test',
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

    const sessionRepo = {
      create: vi.fn(),
      getById: vi.fn().mockResolvedValue(session),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    };

    const messageRepo = {
      create: vi.fn(async (input: NewMessage) => ({
        id: input.id,
        sessionId: input.sessionId,
        role: input.role,
        content: input.content,
        imageUrl: input.imageUrl ?? null,
        toolCalls: input.toolCalls ?? null,
        parts: input.parts ?? null,
        createdAt: input.createdAt ?? new Date(),
      })),
      listBySession: vi.fn().mockResolvedValue([]),
      listBySessionChronological: vi.fn().mockResolvedValue([]),
      listAllBySessionChronological: vi.fn().mockResolvedValue([]),
    };

    const approvalRepo = {
      create: vi.fn().mockResolvedValue({} as never),
      getById: vi.fn().mockResolvedValue(undefined),
      listPendingBySession: vi.fn().mockResolvedValue([]),
      updateStatus: vi.fn(),
    };

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Hola' }]),
      responseMessages: new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('responseMessages boom')), 10);
      }),
    });

    const chatService = new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createMockToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
    });

    const res = await chatService.streamResponse(sessionId, 'Hola');
    const sse = await readSseBody(res);
    expect(sse).toContain('Hola');
    expect(sse).toContain('event: done');
    expect(sse).toContain('"reason":"complete"');
  });
});
