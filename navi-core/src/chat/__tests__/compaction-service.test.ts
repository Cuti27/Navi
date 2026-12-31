import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CompactionService, pruneToolOutput } from '../compaction-service.js';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import type { MessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { createTestDb } from '../../test/setup.js';
import type { TestDb } from '../../test/setup.js';
import { buildMessage, buildSession } from '../../test/factories.js';
import type { AIProvider } from '../../providers/ai-provider.js';
import type { Session, Message } from '../../db/schema.js';

vi.mock('ai', () => ({
  generateText: vi.fn().mockResolvedValue({
    text: 'Resumen compactado de la conversación.',
  }),
}));

function createMockSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    title: 'Test',
    contextSummary: 'Resumen anterior.',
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
    ...overrides,
  };
}

function createMockMessage(id: string, sessionId: string, index: number): Message {
  return {
    id,
    sessionId,
    role: 'user',
    content: `Mensaje ${index}`,
    imageUrl: null,
    toolCalls: null,
    parts: null,
    createdAt: new Date(Date.now() + index * 1000),
  };
}

function createMockProvider(): AIProvider {
  return {
    name: 'openai' as never,
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn((id: string) => ({ 'x-test-session': id })),
  };
}

describe('CompactionService', () => {
  let sessionRepo: SessionRepository;
  let messageRepo: MessageRepository;
  let provider: AIProvider;
  let service: CompactionService;

  beforeEach(() => {
    vi.clearAllMocks();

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

    provider = createMockProvider();

    service = new CompactionService({
      provider,
      modelId: 'test-model',
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      threshold: 5,
      maxHistoryMessages: 3,
    });
  });

  it('does nothing when session is not found', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    await service.checkAndCompact('nonexistent');
    expect(messageRepo.listAllBySessionChronological).not.toHaveBeenCalled();
  });

  it('does nothing when message count is below maxHistoryMessages', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(createMockSession('s1'));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(
      Array.from({ length: 2 }, (_, i) => createMockMessage(`m${i}`, 's1', i)),
    );
    await service.checkAndCompact('s1');
    expect(sessionRepo.update).not.toHaveBeenCalled();
  });

  it('does nothing when messages since last compaction are below threshold', async () => {
    const session = createMockSession('s1', { lastCompactedMessageId: 'm0' });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);
    // 4 messages total (> maxHistoryMessages=3), but only 3 since watermark m0
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(
      Array.from({ length: 4 }, (_, i) => createMockMessage(`m${i}`, 's1', i)),
    );
    await service.checkAndCompact('s1');
    expect(sessionRepo.update).not.toHaveBeenCalled();
  });

  it('triggers compaction when threshold is exceeded', async () => {
    const session = createMockSession('s1', { lastCompactedMessageId: null });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);

    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { 'x-test-session': 's1' },
      }),
    );
    expect(sessionRepo.update).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({
        contextSummary: 'Resumen compactado de la conversación.',
        lastCompactedMessageId: expect.any(String),
      }),
    );
  });

  it('preserves existing summary when compacting', async () => {
    const session = createMockSession('s1', {
      lastCompactedMessageId: null,
      contextSummary: 'Resumen anterior.',
    });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);

    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    const callArgs = vi.mocked(generateText).mock.calls[0][0];
    const prompt = callArgs.prompt as string;
    expect(prompt).toContain('Resumen anterior');
    expect(prompt).toContain('Mensaje 0');
    expect(prompt).toContain('Mensaje 6');
  });

  it('recovers from compaction error gracefully', async () => {
    vi.mocked(sessionRepo.getById).mockRejectedValue(new Error('DB error'));
    await expect(service.checkAndCompact('s1')).resolves.not.toThrow();
  });

  it('absorbs compactionCheckpoint into the summary prompt and clears it', async () => {
    const session = createMockSession('s1', {
      lastCompactedMessageId: null,
      compactionCheckpoint: 'El usuario prefiere respuestas en formato lista.',
    });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);
    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt as string;
    expect(prompt).toContain('## Checkpoint explícito del agente');
    expect(prompt).toContain('El usuario prefiere respuestas en formato lista.');
    expect(sessionRepo.update).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({
        contextSummary: 'Resumen compactado de la conversación.',
        lastCompactedMessageId: 'm6',
        compactionCheckpoint: null,
      }),
    );
  });

  it('omits the checkpoint section when the checkpoint is empty', async () => {
    const session = createMockSession('s1', {
      lastCompactedMessageId: null,
      compactionCheckpoint: '   ',
    });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);
    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt as string;
    expect(prompt).not.toContain('## Checkpoint explícito del agente');
  });

  it('prunes long tool messages in the summary prompt while keeping head and tail', async () => {
    const session = createMockSession('s1', { lastCompactedMessageId: null });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);
    const toolContent = `CABECERA_TOOL ${'x'.repeat(5000)} ERROR_FINAL_TOOL`;
    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    messages[0] = {
      ...messages[0]!,
      role: 'tool',
      content: toolContent,
    };
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt as string;
    expect(prompt).toContain('CABECERA_TOOL');
    expect(prompt).toContain('ERROR_FINAL_TOOL');
    expect(prompt).toContain('…[omitidos');
    expect(prompt).not.toContain(toolContent);
  });

  it('keeps only the latest maxHistoryMessages outside the compacted prompt', async () => {
    const session = createMockSession('s1', { lastCompactedMessageId: null });
    vi.mocked(sessionRepo.getById).mockResolvedValue(session);
    const messages = Array.from({ length: 10 }, (_, i) => createMockMessage(`m${i}`, 's1', i));
    vi.mocked(messageRepo.listAllBySessionChronological).mockResolvedValue(messages);

    await service.checkAndCompact('s1');

    const { generateText } = await import('ai');
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt as string;
    expect(prompt).toContain('Mensaje 6');
    expect(prompt).not.toContain('Mensaje 7');
    expect(prompt).not.toContain('Mensaje 9');
  });
});

describe('pruneToolOutput', () => {
  it('returns short text untouched', () => {
    expect(pruneToolOutput('cabecera y error final')).toBe('cabecera y error final');
    expect(pruneToolOutput('x'.repeat(1200))).toBe('x'.repeat(1200));
  });

  it('returns an empty string when maxChars is non-positive', () => {
    expect(pruneToolOutput('cualquier cosa', 0)).toBe('');
    expect(pruneToolOutput('cualquier cosa', -10)).toBe('');
  });

  it('keeps the start and the trailing error/result with an omission marker', () => {
    const text = `INICIO ${'a'.repeat(3000)} ERROR_FINAL`;
    const pruned = pruneToolOutput(text);

    expect(pruned).toContain('INICIO');
    expect(pruned).toContain('ERROR_FINAL');
    expect(pruned).toContain(`\n…[omitidos ${text.length - 1200} caracteres]…\n`);
    expect(pruned.length).toBeLessThan(text.length);
    expect(pruned.startsWith('INICIO')).toBe(true);
    expect(pruned.endsWith('ERROR_FINAL')).toBe(true);
  });

  it('respects a custom maxChars split of roughly 60% head and 40% tail', () => {
    const text = `${'H'.repeat(100)}${'M'.repeat(200)}${'T'.repeat(100)}`;
    const pruned = pruneToolOutput(text, 100);
    const [head, tail] = pruned.split('\n…[omitidos 300 caracteres]…\n');
    expect(head).toBe('H'.repeat(60));
    expect(tail).toBe('T'.repeat(40));
  });
});

describe('CompactionService with SQLite', () => {
  let testDb: TestDb;
  let sessionRepository: DrizzleSessionRepository;
  let messageRepository: DrizzleMessageRepository;
  let service: CompactionService;
  let sessionId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    testDb = createTestDb();
    sessionRepository = new DrizzleSessionRepository(testDb.db);
    messageRepository = new DrizzleMessageRepository(testDb.db);

    const session = buildSession({ title: 'Sesión compactable' });
    sessionId = session.id;
    await sessionRepository.create(session);

    const base = new Date('2026-01-01T00:00:00Z').getTime();
    for (let i = 0; i < 10; i++) {
      await messageRepository.create(
        buildMessage(sessionId, {
          id: `message-${i}`,
          role: i % 2 === 0 ? 'user' : 'assistant',
          content: `Contenido ${i}`,
          createdAt: new Date(base + i * 1000),
        }),
      );
    }
    await sessionRepository.update(sessionId, {
      compactionCheckpoint: 'Checkpoint que debe absorberse',
    });

    service = new CompactionService({
      provider: createMockProvider(),
      modelId: 'test-model',
      sessionRepository,
      messageRepository,
      threshold: 5,
      maxHistoryMessages: 3,
    });
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('never deletes message rows and clears the checkpoint atomically', async () => {
    await service.checkAndCompact(sessionId);

    const allMessages = await messageRepository.listAllBySessionChronological(sessionId);
    expect(allMessages).toHaveLength(10);
    expect(allMessages.map((m) => m.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `message-${i}`),
    );

    const updated = await sessionRepository.getById(sessionId);
    expect(updated?.contextSummary).toBe('Resumen compactado de la conversación.');
    expect(updated?.lastCompactedMessageId).toBe('message-6');
    expect(updated?.compactionCheckpoint).toBeNull();
  });

  it('includes the persisted checkpoint in the compaction prompt', async () => {
    await service.checkAndCompact(sessionId);

    const { generateText } = await import('ai');
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt as string;
    expect(prompt).toContain('## Checkpoint explícito del agente');
    expect(prompt).toContain('Checkpoint que debe absorberse');
  });
});
