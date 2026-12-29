import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ModelMessage } from 'ai';
import { ChatService, formatSafeStreamError } from '../chat-service.js';
import { createChatRoute } from '../../routes/v1/chat.route.js';
import { createTestDb, type TestDb } from '../../test/setup.js';
import { buildSession } from '../../test/factories.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from '../../db/repositories/approval.repository.js';
import { DrizzleFileRepository } from '../../db/repositories/file.repository.js';
import { FileStore } from '../../files/file-store.js';
import { createMockToolExecutor } from '../../test/mocks/mcp-service.mock.js';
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

function createGatedIterable<T>(chunks: T[]): { iterable: AsyncIterable<T>; release: () => void } {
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

function createProvider(): AIProvider {
  return {
    name: 'openai' as never,
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn(() => ({})),
  };
}

describe('chat images, cancellation and notify-on-finish', () => {
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let messageRepo: DrizzleMessageRepository;
  let approvalRepo: DrizzleApprovalRepository;
  let fileRepo: DrizzleFileRepository;
  let fileStore: FileStore;
  let filesDir: string;
  let sessionId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    testDb = createTestDb();
    sessionRepo = new DrizzleSessionRepository(testDb.db);
    messageRepo = new DrizzleMessageRepository(testDb.db);
    approvalRepo = new DrizzleApprovalRepository(testDb.db);
    fileRepo = new DrizzleFileRepository(testDb.db);
    filesDir = mkdtempSync(join(tmpdir(), 'navi-chat-images-'));
    fileStore = new FileStore(filesDir);
    const session = await sessionRepo.create(buildSession({ title: 'Conversación con imágenes' }));
    sessionId = session.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testDb.destroy();
    rmSync(filesDir, { recursive: true, force: true });
  });

  function createChatService(
    overrides: Partial<ConstructorParameters<typeof ChatService>[0]> = {},
  ) {
    return new ChatService({
      provider: createProvider(),
      modelId: 'text-model',
      toolExecutor: createMockToolExecutor(),
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
      fileStore,
      fileRepository: fileRepo,
      ...overrides,
    });
  }

  async function storeImage(
    targetSessionId: string,
    bytes: Buffer,
    mediaType = 'image/png',
  ): Promise<string> {
    const id = randomUUID();
    await fileStore.writeFile(targetSessionId, id, bytes);
    await fileRepo.create({
      id,
      sessionId: targetSessionId,
      mediaType,
      fileName: 'foto.png',
      size: bytes.byteLength,
    });
    return id;
  }

  it('loads valid attachmentIds as image parts and resolves the vision model', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const fileId = await storeImage(sessionId, bytes);

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Es un gato.' }]),
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Es un gato.' }] },
      ]),
    });

    const assistantProvider = createProvider();
    const visionProvider = createProvider();
    const resolveModel = vi.fn((role: 'assistant' | 'vision') =>
      role === 'vision'
        ? { provider: visionProvider, modelId: 'vision-model' }
        : { provider: assistantProvider, modelId: 'text-model' },
    );

    const chatService = createChatService({
      provider: assistantProvider,
      modelId: 'text-model',
      resolveModel,
    });

    const res = await chatService.streamResponse(sessionId, '¿Qué ves?', false, [fileId]);
    expect(res.status).toBe(200);
    const output = await readSseBody(res);
    expect(output).toContain('Es un gato.');
    expect(output).toContain('"reason":"complete"');

    expect(resolveModel).toHaveBeenCalledWith('vision');
    expect(visionProvider.getModel).toHaveBeenCalledWith('vision-model');
    expect(assistantProvider.getModel).not.toHaveBeenCalled();

    const streamArgs = mockStreamText.mock.calls.at(-1)?.[0] as { messages: ModelMessage[] };
    const userMessage = [...streamArgs.messages].reverse().find((m) => m.role === 'user');
    expect(Array.isArray(userMessage?.content)).toBe(true);
    const content = userMessage?.content as Array<{
      type: string;
      text?: string;
      image?: Uint8Array;
      mediaType?: string;
    }>;
    expect(content.some((part) => part.type === 'text' && part.text === '¿Qué ves?')).toBe(true);
    const imagePart = content.find((part) => part.type === 'image');
    expect(imagePart).toBeDefined();
    expect(imagePart?.mediaType).toBe('image/png');
    expect(Buffer.from(imagePart!.image!)).toEqual(bytes);

    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const persistedUser = history.find((m) => m.role === 'user');
    expect(persistedUser?.parts).toEqual([
      { type: 'text', text: '¿Qué ves?' },
      { type: 'file', id: fileId, mediaType: 'image/png' },
    ]);
  });

  it('rejects attachments that belong to another session or do not exist', async () => {
    const otherSession = await sessionRepo.create(buildSession({ title: 'Otra' }));
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const foreignFileId = await storeImage(otherSession.id, bytes, 'image/jpeg');

    const chatService = createChatService();
    const forbidden = await chatService.streamResponse(sessionId, 'Hola', false, [foreignFileId]);
    expect([403, 404]).toContain(forbidden.status);
    expect(mockStreamText).not.toHaveBeenCalled();

    const missing = await chatService.streamResponse(sessionId, 'Hola', false, [randomUUID()]);
    expect(missing.status).toBe(404);
    expect(mockStreamText).not.toHaveBeenCalled();
  });

  it('POST /chat/:sessionId/cancel aborts the abortSignal and closes with cancelled', async () => {
    const returnSpy = vi.fn(async () => ({ done: true, value: undefined }));
    mockStreamText.mockReturnValueOnce({
      fullStream: {
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise<IteratorResult<unknown>>(() => {}),
            return: returnSpy,
          };
        },
      },
      responseMessages: Promise.resolve([]),
    });

    const chatService = createChatService();
    const app = createChatRoute(chatService);

    const res = await chatService.streamResponse(sessionId, 'Hola');
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(mockStreamText).toHaveBeenCalledTimes(1));
    const streamArgs = mockStreamText.mock.calls[0]?.[0] as { abortSignal: AbortSignal };
    expect(streamArgs.abortSignal.aborted).toBe(false);

    const cancelRes = await app.request(`/chat/${sessionId}/cancel`, { method: 'POST' });
    expect(cancelRes.status).toBe(200);
    expect(await cancelRes.json()).toEqual({ cancelled: true });
    expect(streamArgs.abortSignal.aborted).toBe(true);

    const output = await readSseBody(res);
    expect(output).toContain('"reason":"cancelled"');
    expect(output).not.toContain('event: error');
    expect(returnSpy).toHaveBeenCalled();
  });

  it('only invokes onRunNotifyFinish when notifyOnFinish is enabled', async () => {
    const onRunNotifyFinish = vi.fn().mockResolvedValue(undefined);
    const chatService = createChatService({ onRunNotifyFinish });

    const firstGate = createGatedIterable([{ type: 'text-delta', text: 'Listo' }]);
    mockStreamText.mockReturnValueOnce({
      fullStream: firstGate.iterable,
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Listo' }] },
      ]),
    });

    const firstRes = await chatService.streamResponse(sessionId, 'Primero');
    expect(chatService.setSessionNotifyOnFinish(sessionId, true)).toEqual({
      active: true,
      notifyOnFinish: true,
    });
    firstGate.release();
    const firstOutput = await readSseBody(firstRes);
    expect(firstOutput).toContain('"reason":"complete"');

    await vi.waitFor(() => expect(onRunNotifyFinish).toHaveBeenCalledTimes(1));
    expect(onRunNotifyFinish).toHaveBeenCalledWith({
      sessionId,
      sessionTitle: 'Conversación con imágenes',
      reason: 'complete',
      previewText: 'Listo',
    });

    const secondGate = createGatedIterable([{ type: 'text-delta', text: 'Segundo' }]);
    mockStreamText.mockReturnValueOnce({
      fullStream: secondGate.iterable,
      responseMessages: Promise.resolve([
        { role: 'assistant', content: [{ type: 'text', text: 'Segundo' }] },
      ]),
    });

    const secondRes = await chatService.streamResponse(sessionId, 'Segundo');
    expect(chatService.setSessionNotifyOnFinish(sessionId, false)).toEqual({
      active: true,
      notifyOnFinish: false,
    });
    secondGate.release();
    const secondOutput = await readSseBody(secondRes);
    expect(secondOutput).toContain('"reason":"complete"');

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onRunNotifyFinish).toHaveBeenCalledTimes(1);
  });

  it('maps vision-unsupported errors to a safe Spanish message', () => {
    expect(formatSafeStreamError(new Error('This model does not support image_url'))).toBe(
      'El modelo actual no soporta imágenes. Configura VISION_AI_PROVIDER/VISION_AI_MODEL o un modelo multimodal.',
    );
  });
});
