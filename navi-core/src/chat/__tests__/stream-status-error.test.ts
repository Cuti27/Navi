import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ModelMessage } from 'ai';
import { ChatService } from '../chat-service.js';
import { createTestDb, type TestDb } from '../../test/setup.js';
import { buildSession } from '../../test/factories.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from '../../db/repositories/approval.repository.js';
import { createMockToolExecutor } from '../../test/mocks/mcp-service.mock.js';
import type { AIProvider } from '../../providers/ai-provider.js';

const { mockStreamText, mockLimits } = vi.hoisted(() => ({
  mockStreamText: vi.fn(),
  mockLimits: { inactivityMs: 120_000 },
}));

vi.mock('ai', () => ({
  streamText: (...args: unknown[]) => mockStreamText(...args),
  generateText: vi.fn().mockResolvedValue({ text: 'Resumen de prueba.' }),
  isStepCount: () => () => true,
}));

vi.mock('../../config/limits.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../config/limits.js')>();
  return { ...actual, getStreamInactivityMs: () => mockLimits.inactivityMs };
});

function createAsyncIterable<T>(chunks: T[], returnSpy?: () => Promise<IteratorResult<T>>) {
  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next: async () => {
          if (i >= chunks.length) return { done: true, value: undefined as unknown as T };
          return { value: chunks[i++], done: false };
        },
        return: returnSpy ?? (async () => ({ done: true, value: undefined as unknown as T })),
      };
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

function createProvider(): AIProvider {
  return {
    name: 'opencode',
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn(() => ({})),
  };
}

describe('chat stream status and error handling', () => {
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let messageRepo: DrizzleMessageRepository;
  let approvalRepo: DrizzleApprovalRepository;
  let sessionId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockLimits.inactivityMs = 120_000;
    testDb = createTestDb();
    sessionRepo = new DrizzleSessionRepository(testDb.db);
    messageRepo = new DrizzleMessageRepository(testDb.db);
    approvalRepo = new DrizzleApprovalRepository(testDb.db);
    const session = await sessionRepo.create(buildSession({ title: 'Stream status test' }));
    sessionId = session.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testDb.destroy();
  });

  function createChatService(keepaliveIntervalMs?: number): ChatService {
    return new ChatService({
      provider: createProvider(),
      modelId: 'test-model',
      toolExecutor: createMockToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
      ...(keepaliveIntervalMs ? { keepaliveIntervalMs } : {}),
    });
  }

  it('emits deduplicated event: status frames for reasoning, tools and results, resetting after text-delta', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([
        { type: 'reasoning-start', id: 'r1' },
        { type: 'reasoning-delta', id: 'r1', text: 'pensando...' },
        { type: 'tool-input-start', id: 't1', toolName: 'prototype_write_files' },
        { type: 'tool-call', toolCallId: 'c1', toolName: 'prototype_write_files', input: {} },
        {
          type: 'tool-result',
          toolCallId: 'c1',
          toolName: 'prototype_write_files',
          output: { ok: true },
        },
        { type: 'text-delta', text: 'Resultado: ' },
        { type: 'tool-error', toolCallId: 'c2', toolName: 'prototype_read_file', error: 'fail' },
        { type: 'text-delta', text: 'sigo ' },
        { type: 'tool-call', toolCallId: 'c3', toolName: 'prototype_create', input: {} },
        { type: 'text-delta', text: 'Listo' },
        { type: 'tool-call', toolCallId: 'c4', toolName: 'prototype_create', input: {} },
      ]),
      responseMessages: Promise.resolve([]),
    });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Genera un prototipo');
    const output = await readSseBody(res);

    const statuses = eventPayloads(output, 'status');
    expect(statuses.map((s) => s.message)).toEqual([
      'Pensando...',
      'Generando archivos del prototipo...',
      'Escribiendo archivos del prototipo...',
      'Procesando resultado...',
      'Procesando error de herramienta...',
      'Creando prototipo...',
      'Creando prototipo...',
    ]);
    expect(statuses[0]).toEqual({ phase: 'thinking', message: 'Pensando...' });
    expect(statuses[1]).toEqual({
      phase: 'tool',
      message: 'Generando archivos del prototipo...',
      toolName: 'prototype_write_files',
    });
    expect(statuses[2]).toEqual({
      phase: 'tool',
      message: 'Escribiendo archivos del prototipo...',
      toolName: 'prototype_write_files',
    });
    // reasoning-start + reasoning-delta only emitted one thinking status
    expect(statuses.filter((s) => s.message === 'Pensando...')).toHaveLength(1);

    expect(output).toContain('event: tool-result');
    expect(output).toContain('"reason":"complete"');
  });

  it('propagates provider error parts as sanitized event: error and done(error) without 10s wait or unhandled rejection', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([
        {
          type: 'error',
          error: {
            statusCode: 401,
            message: 'Unauthorized Bearer sk-secret-123 api_key=sk-secret-123 token=sk-secret-123',
          },
        },
      ]),
      responseMessages: new Promise<ModelMessage[]>((_, reject) => {
        setTimeout(() => reject(new Error('sdk rejected after error')), 30);
      }),
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const startedAt = Date.now();
      const chatService = createChatService();
      const res = await chatService.streamResponse(sessionId, 'Hola');
      const output = await readSseBody(res);
      const elapsed = Date.now() - startedAt;

      await new Promise((resolve) => setTimeout(resolve, 70));

      expect(elapsed).toBeLessThan(2000);
      expect(unhandled).toEqual([]);
      expect(output).not.toContain('sk-secret-123');
      const errors = eventPayloads(output, 'error');
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toBe(
        'Error de autenticación con el proveedor de IA (401). Revisa AI_PROVIDER_API_KEY.',
      );
      const done = eventPayloads(output, 'done');
      expect(done).toHaveLength(1);
      expect(done[0]).toEqual({ reason: 'error', pendingCount: 0 });
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('does not wait 10s for pending responseMessages when the stream errored', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'error', error: { statusCode: 429 } }]),
      responseMessages: new Promise<ModelMessage[]>(() => {}),
    });

    const startedAt = Date.now();
    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(1500);
    expect(output).toContain('Límite de peticiones alcanzado');
    expect(output).toContain('"reason":"error"');
  });

  it('handles inactivity timeout: aborts stream signal, clears timer, closes iterator and emits error + done(error)', async () => {
    mockLimits.inactivityMs = 15;
    const returnSpy = vi.fn(async () => ({ done: true, value: undefined }));
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    let capturedAbortSignal: AbortSignal | undefined;

    mockStreamText.mockImplementationOnce((options: { abortSignal?: AbortSignal }) => {
      capturedAbortSignal = options.abortSignal;
      return {
        fullStream: neverIterable<unknown>(returnSpy),
        responseMessages: Promise.resolve([]),
      };
    });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    expect(capturedAbortSignal).toBeInstanceOf(AbortSignal);
    expect(capturedAbortSignal?.aborted).toBe(true);
    expect(capturedAbortSignal?.reason).toBe('inactivity_timeout');
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(returnSpy).toHaveBeenCalledTimes(1);
    const errors = eventPayloads(output, 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe('Tiempo de espera agotado esperando respuesta del modelo.');
    const done = eventPayloads(output, 'done');
    expect(done).toHaveLength(1);
    expect(done[0]).toEqual({ reason: 'error', pendingCount: 0 });
  });

  it('does not arm an inactivity timer when STREAM_INACTIVITY_MS is 0', async () => {
    mockLimits.inactivityMs = 0;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const delayedIterable = {
      [Symbol.asyncIterator]() {
        let i = 0;
        return {
          next: async () => {
            if (i === 0) {
              i++;
              await new Promise((resolve) => setTimeout(resolve, 60));
              return { done: false, value: { type: 'text-delta', text: 'Hola' } };
            }
            return { done: true, value: undefined };
          },
          return: async () => ({ done: true, value: undefined }),
        };
      },
    };

    mockStreamText.mockReturnValueOnce({
      fullStream: delayedIterable,
      responseMessages: Promise.resolve([]),
    });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    const zeroDelayTimers = setTimeoutSpy.mock.calls.filter(([, delay]) => delay === 0);
    expect(zeroDelayTimers).toHaveLength(0);
    expect(eventPayloads(output, 'error')).toHaveLength(0);
    const done = eventPayloads(output, 'done');
    expect(done).toHaveLength(1);
    expect(done[0]).toEqual({ reason: 'complete', pendingCount: 0 });
  });

  it('emits deduplicated thinking status for later steps and re-emits it after text-delta', async () => {
    let onStepStart: ((event: { stepNumber: number }) => void) | undefined;
    mockStreamText.mockImplementationOnce(
      (options: { onStepStart?: (event: { stepNumber: number }) => void }) => {
        onStepStart = options.onStepStart;
        return {
          fullStream: {
            [Symbol.asyncIterator]() {
              let i = 0;
              return {
                next: async () => {
                  switch (i++) {
                    case 0:
                      onStepStart?.({ stepNumber: 1 });
                      return { done: false, value: { type: 'step-start' } };
                    case 1:
                      onStepStart?.({ stepNumber: 2 });
                      return { done: false, value: { type: 'step-start' } };
                    case 2:
                      return { done: false, value: { type: 'text-delta', text: 'Hola' } };
                    case 3:
                      onStepStart?.({ stepNumber: 3 });
                      return { done: false, value: { type: 'step-start' } };
                    case 4:
                      onStepStart?.({ stepNumber: 4 });
                      return { done: false, value: { type: 'step-start' } };
                    case 5:
                      return { done: false, value: { type: 'text-delta', text: ' mundo' } };
                    case 6:
                      onStepStart?.({ stepNumber: 5 });
                      return { done: false, value: { type: 'step-start' } };
                    default:
                      return { done: true, value: undefined };
                  }
                },
                return: async () => ({ done: true, value: undefined }),
              };
            },
          },
          responseMessages: Promise.resolve([]),
        };
      },
    );

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    const statuses = eventPayloads(output, 'status');
    expect(statuses).toEqual([
      { phase: 'thinking', message: 'Pensando...' },
      { phase: 'thinking', message: 'Pensando...' },
      { phase: 'thinking', message: 'Pensando...' },
    ]);
  });

  it('emits periodic keepalives and stops the interval when the stream ends', async () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const delayedIterable = {
      [Symbol.asyncIterator]() {
        let first = true;
        return {
          next: async () => {
            if (first) {
              first = false;
              await new Promise((resolve) => setTimeout(resolve, 120));
              return { done: false, value: { type: 'text-delta', text: 'Hola' } };
            }
            return { done: true, value: undefined };
          },
          return: async () => ({ done: true, value: undefined }),
        };
      },
    };

    mockStreamText.mockReturnValueOnce({
      fullStream: delayedIterable,
      responseMessages: Promise.resolve([]),
    });

    const chatService = createChatService(25);
    const res = await chatService.streamResponse(sessionId, 'Hola');
    const output = await readSseBody(res);

    const keepaliveCount = output.split(': keepalive\n\n').length - 1;
    expect(keepaliveCount).toBeGreaterThanOrEqual(2);
    expect(clearIntervalSpy).toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(output.split(': keepalive\n\n').length - 1).toBe(keepaliveCount);
  });
});
