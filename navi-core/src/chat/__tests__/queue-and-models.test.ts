import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ChatService } from '../chat-service.js';
import { createTestDb, type TestDb } from '../../test/setup.js';
import { buildSession } from '../../test/factories.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from '../../db/repositories/approval.repository.js';
import { createMockToolExecutor } from '../../test/mocks/mcp-service.mock.js';
import { ModelRouter } from '../../providers/model-router.js';
import type { AIProvider } from '../../providers/ai-provider.js';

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

function createGatedIterable<T>(chunks: T[]): {
  iterable: AsyncIterable<T>;
  release: () => void;
} {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release,
    iterable: {
      [Symbol.asyncIterator]() {
        let i = 0;
        return {
          next: async () => {
            await gate;
            if (i >= chunks.length) return { done: true, value: undefined as T };
            return { value: chunks[i++], done: false };
          },
          return: async () => ({ done: true, value: undefined as T }),
        };
      },
    },
  };
}

function neverIterable<T>(returnSpy: () => Promise<IteratorResult<T>>) {
  return {
    [Symbol.asyncIterator]() {
      return {
        next: () => new Promise<IteratorResult<T>>(() => {}),
        return: returnSpy,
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

function eventPayloads(output: string, eventName: string): Array<Record<string, unknown>> {
  return output
    .split('\n\n')
    .filter((frame) => frame.startsWith(`event: ${eventName}\n`))
    .map((frame) => {
      const dataLine = frame.split('\n').find((line) => line.startsWith('data: '));
      return JSON.parse((dataLine ?? 'data: null').slice(6)) as Record<string, unknown>;
    });
}

function createProvider(name: AIProvider['name'] = 'openai'): AIProvider {
  return {
    name,
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn(() => ({})),
  };
}

describe('message queue, model selection and token usage', () => {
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
    const session = await sessionRepo.create(buildSession({ title: 'Queue test' }));
    sessionId = session.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testDb.destroy();
  });

  function createChatService(
    overrides: Partial<ConstructorParameters<typeof ChatService>[0]> = {},
  ) {
    return new ChatService({
      provider: createProvider(),
      modelId: 'text-model',
      toolExecutor: createMockToolExecutor({ getEnabledTools: async () => ({}) }),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
      ...overrides,
    });
  }

  it('drains two queued messages FIFO within the same run', async () => {
    const firstGate = createGatedIterable([{ type: 'text-delta', text: 'Turno 1' }]);
    mockStreamText
      .mockReturnValueOnce({
        fullStream: firstGate.iterable,
        responseMessages: Promise.resolve([
          { role: 'assistant', content: [{ type: 'text', text: 'Turno 1' }] },
        ]),
        totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      })
      .mockReturnValueOnce({
        fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Turno 2' }]),
        responseMessages: Promise.resolve([
          { role: 'assistant', content: [{ type: 'text', text: 'Turno 2' }] },
        ]),
        totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      })
      .mockReturnValueOnce({
        fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Turno 3' }]),
        responseMessages: Promise.resolve([
          { role: 'assistant', content: [{ type: 'text', text: 'Turno 3' }] },
        ]),
        totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Mensaje inicial');
    await vi.waitFor(() => expect(mockStreamText).toHaveBeenCalledTimes(1));

    const firstQueued = await chatService.enqueueMessage(sessionId, 'Segundo');
    const secondQueued = await chatService.enqueueMessage(sessionId, 'Tercero');
    expect(firstQueued.status).toBe(202);
    expect(secondQueued.status).toBe(202);
    expect(chatService.getQueuedMessages(sessionId).map((item) => item.message)).toEqual([
      'Segundo',
      'Tercero',
    ]);

    firstGate.release();
    const output = await readSseBody(res);

    expect(mockStreamText).toHaveBeenCalledTimes(3);
    expect(output).toContain('Turno 1');
    expect(output).toContain('Turno 2');
    expect(output).toContain('Turno 3');
    const started = eventPayloads(output, 'queued-message-started');
    expect(started.map((item) => item.message)).toEqual(['Segundo', 'Tercero']);
    expect(output).toContain('"reason":"complete"');
    expect(chatService.getQueuedMessages(sessionId)).toEqual([]);

    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const userMessages = history.filter((message) => message.role === 'user');
    expect(userMessages.map((message) => message.content)).toEqual([
      'Mensaje inicial',
      'Segundo',
      'Tercero',
    ]);
    const assistantMessages = history.filter((message) => message.role === 'assistant');
    expect(assistantMessages.map((message) => message.content)).toEqual([
      'Turno 1',
      'Turno 2',
      'Turno 3',
    ]);
  });

  it('redirects the active turn, sanitizes hanging tool calls and starts the redirect prompt', async () => {
    const approvalId = randomUUID();
    const toolCallId = randomUUID();
    const hangingToolCallId = randomUUID();

    await messageRepo.create({
      id: randomUUID(),
      sessionId,
      role: 'assistant',
      content: 'Llamando herramientas',
      toolCalls: [
        { toolCallId, toolName: 'test_tool' },
        { toolCallId: hangingToolCallId, toolName: 'test_tool' },
      ] as never,
      parts: [
        {
          type: 'tool-call',
          toolCallId,
          toolName: 'test_tool',
          input: {},
        },
        {
          type: 'tool-call',
          toolCallId: hangingToolCallId,
          toolName: 'test_tool',
          input: {},
        },
      ] as never,
    });
    await approvalRepo.create({
      id: approvalId,
      sessionId,
      toolCallId,
      toolName: 'test_tool',
      input: {} as never,
      description: 'Test approval',
      status: 'pending',
    });

    const returnSpy = vi.fn(async () => ({ done: true, value: undefined }));
    mockStreamText
      .mockReturnValueOnce({
        fullStream: neverIterable(returnSpy),
        responseMessages: Promise.resolve([]),
      })
      .mockReturnValueOnce({
        fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Respuesta redirigida' }]),
        responseMessages: Promise.resolve([
          { role: 'assistant', content: [{ type: 'text', text: 'Respuesta redirigida' }] },
        ]),
        totalUsage: Promise.resolve({ inputTokens: 2, outputTokens: 3 }),
      });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Mensaje inicial');
    await vi.waitFor(() => expect(mockStreamText).toHaveBeenCalledTimes(1));

    const firstStreamArgs = mockStreamText.mock.calls[0]?.[0] as { abortSignal: AbortSignal };
    expect(firstStreamArgs.abortSignal.aborted).toBe(false);

    const redirected = await chatService.redirectActiveRun(sessionId, 'Nuevo rumbo');
    expect(redirected.status).toBe(202);
    expect(firstStreamArgs.abortSignal.aborted).toBe(true);
    expect(firstStreamArgs.abortSignal.reason).toBe('user_redirected');

    const output = await readSseBody(res);
    expect(output).toContain('event: redirecting');
    expect(output).toContain('"message":"Nuevo rumbo"');
    expect(output).toContain('event: queued-message-started');
    expect(output).toContain('Respuesta redirigida');
    expect(output).toContain('"reason":"complete"');
    expect(returnSpy).toHaveBeenCalled();

    const updatedApproval = await approvalRepo.getById(approvalId);
    expect(updatedApproval?.status).toBe('denied');

    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const userMessages = history.filter((message) => message.role === 'user');
    expect(userMessages.map((message) => message.content)).toEqual([
      'Mensaje inicial',
      'Nuevo rumbo',
    ]);
    const toolResults = history
      .filter((message) => message.role === 'tool')
      .flatMap((message) => (Array.isArray(message.parts) ? message.parts : []))
      .filter(
        (part) =>
          part && typeof part === 'object' && (part as { type?: unknown }).type === 'tool-result',
      ) as Array<{ toolCallId?: string }>;
    expect(toolResults.map((part) => part.toolCallId)).toEqual(
      expect.arrayContaining([toolCallId, hangingToolCallId]),
    );
    expect(chatService.getQueuedMessages(sessionId)).toEqual([]);
  });

  it('accumulates totalUsage tokens, emits usage and updates lastAssistantMessageAt', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Primera respuesta' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Primera respuesta' }] },
      ]),
      totalUsage: Promise.resolve({ inputTokens: 12, outputTokens: 8 }),
    });

    const chatService = createChatService();
    const firstRes = await chatService.streamResponse(sessionId, 'Hola');
    const firstOutput = await readSseBody(firstRes);

    const firstUsage = eventPayloads(firstOutput, 'usage');
    expect(firstUsage).toEqual([
      {
        inputTokens: 12,
        outputTokens: 8,
        totalInputTokens: 12,
        totalOutputTokens: 8,
        modelId: 'text-model',
      },
    ]);
    expect(firstOutput.indexOf('event: usage')).toBeLessThan(firstOutput.indexOf('event: done'));

    const afterFirst = await sessionRepo.getById(sessionId);
    expect(afterFirst?.totalInputTokens).toBe(12);
    expect(afterFirst?.totalOutputTokens).toBe(8);
    expect(afterFirst?.lastAssistantMessageAt).toBeInstanceOf(Date);

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Segunda respuesta' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Segunda respuesta' }] },
      ]),
      totalUsage: Promise.resolve({ inputTokens: 3, outputTokens: 4 }),
    });

    const secondRes = await chatService.streamResponse(sessionId, 'Otra vez');
    const secondOutput = await readSseBody(secondRes);
    expect(eventPayloads(secondOutput, 'usage')).toEqual([
      {
        inputTokens: 3,
        outputTokens: 4,
        totalInputTokens: 15,
        totalOutputTokens: 12,
        modelId: 'text-model',
      },
    ]);

    const afterSecond = await sessionRepo.getById(sessionId);
    expect(afterSecond?.totalInputTokens).toBe(15);
    expect(afterSecond?.totalOutputTokens).toBe(12);
    expect(afterSecond?.lastAssistantMessageAt).toBeInstanceOf(Date);
    expect(afterSecond!.lastAssistantMessageAt!.getTime()).toBeGreaterThanOrEqual(
      afterFirst!.lastAssistantMessageAt!.getTime(),
    );
  });

  it('does not break the stream when totalUsage is absent', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Sin uso' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Sin uso' }] },
      ]),
    });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    expect(output).toContain('Sin uso');
    expect(output).toContain('"reason":"complete"');
    expect(eventPayloads(output, 'usage')).toEqual([]);
    const session = await sessionRepo.getById(sessionId);
    expect(session?.totalInputTokens).toBe(0);
    expect(session?.totalOutputTokens).toBe(0);
  });

  it('does not break the stream when totalUsage rejects', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Uso rechazado' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Uso rechazado' }] },
      ]),
      totalUsage: Promise.reject(new Error('usage unavailable')),
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const chatService = createChatService();
      const res = await chatService.streamResponse(sessionId, 'Hola');
      const output = await readSseBody(res);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(output).toContain('Uso rechazado');
      expect(output).toContain('"reason":"complete"');
      expect(eventPayloads(output, 'usage')).toEqual([]);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('resolves the session model override through resolveSessionModel', async () => {
    await sessionRepo.update(sessionId, { modelOverride: 'openai:gpt-4o-mini' });
    const provider = createProvider('openai');
    const router = new ModelRouter({
      assistant: { provider, modelId: 'base-model' },
      extraModels: [
        {
          id: 'openai:gpt-4o-mini',
          provider: 'openai',
          model: 'gpt-4o-mini',
          label: 'gpt-4o-mini (openai)',
        },
      ],
    });
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Con override' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Con override' }] },
      ]),
      totalUsage: Promise.resolve({ inputTokens: 2, outputTokens: 1 }),
    });

    const chatService = createChatService({
      provider,
      modelId: 'base-model',
      resolveSessionModel: (opts) => router.resolveForSession(opts),
    });
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    expect(output).toContain('Con override');
    expect(provider.getModel).toHaveBeenCalledWith('gpt-4o-mini');
    expect(provider.getModel).not.toHaveBeenCalledWith('base-model');
    expect(eventPayloads(output, 'usage')[0]).toMatchObject({ modelId: 'gpt-4o-mini' });
  });

  it('merges sessionToolsFactory tools into the stream and approved tool execution', async () => {
    const approvalId = randomUUID();
    const toolCallId = randomUUID();
    const execute = vi.fn().mockResolvedValue({ ok: true });
    const sessionTool = {
      description: 'Session scoped tool',
      inputSchema: { safeParse: () => ({ success: true }) },
      execute,
    };
    const sessionToolsFactory = vi.fn(() => ({ session_tool: sessionTool as never }));

    mockStreamText
      .mockReturnValueOnce({
        fullStream: createAsyncIterable([
          {
            type: 'tool-approval-request',
            approvalId,
            toolCall: { toolCallId, toolName: 'session_tool', input: { x: 1 } },
          },
        ]),
        responseMessages: Promise.resolve([
          {
            role: 'assistant',
            content: [
              {
                type: 'tool-call',
                toolCallId,
                toolName: 'session_tool',
                input: { x: 1 },
              },
            ],
          },
        ]),
      })
      .mockReturnValueOnce({
        fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Herramienta lista' }]),
        responseMessages: Promise.resolve([
          { role: 'assistant', content: [{ type: 'text', text: 'Herramienta lista' }] },
        ]),
      });

    const chatService = createChatService({ sessionToolsFactory });
    const firstRes = await chatService.streamResponse(sessionId, 'Usa la herramienta');
    const firstOutput = await readSseBody(firstRes);

    const firstStreamArgs = mockStreamText.mock.calls[0]?.[0] as {
      tools: Record<string, unknown>;
    };
    expect(firstStreamArgs.tools.session_tool).toBe(sessionTool);
    expect(firstOutput).toContain('"reason":"awaiting-approval"');

    const approvalRes = await chatService.streamApprovalResponse(sessionId, [
      { approvalId, approved: true },
    ]);
    expect(approvalRes.status).toBe(200);
    const approvalOutput = await readSseBody(approvalRes);
    expect(execute).toHaveBeenCalledWith({ x: 1 }, { toolCallId, toolName: 'session_tool' });
    expect(approvalOutput).toContain('Herramienta lista');
    expect(approvalOutput).toContain('"reason":"complete"');
  });
});
