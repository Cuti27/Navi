import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { modelMessageSchema, type JSONValue, type ModelMessage } from 'ai';
import { convertToLanguageModelPrompt, createDefaultDownloadFunction } from 'ai/internal';
import { createHistoryTools, HISTORY_READ_ONLY_TOOLS } from '../history-tools.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import type { SearchRepository } from '../../db/repositories/search.repository.js';
import { createTestDb } from '../../test/setup.js';
import type { TestDb } from '../../test/setup.js';
import { buildMessage, buildSession } from '../../test/factories.js';

type ExecutableTool = {
  inputSchema?: { safeParse: (value: unknown) => { success: boolean } };
  execute?: (input: unknown) => Promise<unknown>;
};

function buildToolResultMessages(result: unknown): ModelMessage[] {
  return [
    { role: 'user', content: 'Busca la configuración inicial' },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tc-1',
          toolName: 'history_search',
          input: { query: 'configuracion', limit: 5 },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tc-1',
          toolName: 'history_search',
          output: { type: 'json', value: result as JSONValue },
        },
      ],
    },
  ];
}

async function expectValidModelMessages(result: unknown): Promise<void> {
  const messages = buildToolResultMessages(result);
  for (const message of messages) {
    expect(modelMessageSchema.safeParse(message).success).toBe(true);
  }
  await expect(
    convertToLanguageModelPrompt({
      prompt: { instructions: undefined, messages },
      supportedUrls: {},
      download: createDefaultDownloadFunction(),
    }),
  ).resolves.toBeDefined();
}

describe('history agent tools', () => {
  let testDb: TestDb;
  let sessionRepository: DrizzleSessionRepository;
  let messageRepository: DrizzleMessageRepository;
  let sessionId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    sessionRepository = new DrizzleSessionRepository(testDb.db);
    messageRepository = new DrizzleMessageRepository(testDb.db);

    const session = buildSession({ title: 'Sesión con historial' });
    sessionId = session.id;
    await sessionRepository.create(session);
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('exposes exactly the history read-only tools', () => {
    expect([...HISTORY_READ_ONLY_TOOLS].sort()).toEqual([
      'compaction_checkpoint',
      'history_search',
    ]);
  });

  it('creates both tools with an inputSchema and execute function', () => {
    const tools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
    }) as Record<string, ExecutableTool>;

    expect(Object.keys(tools).sort()).toEqual(['compaction_checkpoint', 'history_search']);
    for (const tool of Object.values(tools)) {
      expect(tool.inputSchema).toBeDefined();
      expect(tool.execute).toBeTypeOf('function');
    }
    expect(tools.history_search.inputSchema?.safeParse({ query: '' })).toEqual(
      expect.objectContaining({ success: false }),
    );
    expect(tools.history_search.inputSchema?.safeParse({ query: 'config', limit: 50 })).toEqual(
      expect.objectContaining({ success: false }),
    );
    expect(tools.compaction_checkpoint.inputSchema?.safeParse({ summary: '' })).toEqual(
      expect.objectContaining({ success: false }),
    );
  });

  it('history_search searches old compacted messages case and accent insensitively without searchRepository', async () => {
    const base = new Date('2026-01-01T00:00:00Z').getTime();
    const oldMessage = buildMessage(sessionId, {
      content: 'La configuración inicial del servidor usa PostgreSQL.',
      createdAt: new Date(base),
    });
    const newerMessage = buildMessage(sessionId, {
      content: 'Mensaje reciente sin relación.',
      createdAt: new Date(base + 1000),
    });
    await messageRepository.create(oldMessage);
    await messageRepository.create(newerMessage);
    // Simulate that the old message is already outside the active window.
    await sessionRepository.update(sessionId, {
      lastCompactedMessageId: newerMessage.id,
      contextSummary: 'Resumen que ya no menciona la base de datos.',
    });

    const tools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
    }) as Record<string, ExecutableTool>;

    const result = (await tools.history_search.execute?.({
      query: 'CONFIGURACION',
      limit: 8,
    })) as {
      query: string;
      count: number;
      results: Array<{ messageId: string; excerpt: string; role: string; createdAt: unknown }>;
    };

    expect(result.query).toBe('CONFIGURACION');
    expect(result.count).toBe(1);
    expect(result.results[0]).toMatchObject({
      messageId: oldMessage.id,
      role: 'user',
    });
    expect(result.results[0]!.excerpt).toContain('configuración');
    expect(result.results[0]!.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(typeof result.results[0]!.createdAt).toBe('string');
    expect(result.results[0]!.createdAt).not.toBeInstanceOf(Date);
  });

  it('history_search delegates to searchRepository when provided', async () => {
    const searchRepository: SearchRepository = {
      reindexAll: vi.fn(),
      searchGlobal: vi.fn(),
      searchSessionMessages: vi.fn().mockReturnValue([
        {
          messageId: 'msg-1',
          sessionId,
          sessionTitle: 'Sesión',
          role: 'assistant',
          excerpt: '...«configuración»...',
          score: -1,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      ]),
    };

    const tools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
      searchRepository,
    }) as Record<string, ExecutableTool>;

    const result = (await tools.history_search.execute?.({
      query: 'configuracion',
      limit: 5,
    })) as {
      count: number;
      results: Array<{ messageId: string; excerpt: string; createdAt: unknown }>;
    };

    expect(searchRepository.searchSessionMessages).toHaveBeenCalledWith(
      sessionId,
      'configuracion',
      5,
    );
    expect(result.count).toBe(1);
    expect(result.results[0]).toMatchObject({
      messageId: 'msg-1',
      excerpt: '...«configuración»...',
      sessionTitle: 'Sesión',
      score: -1,
    });
    expect(result.results[0]!.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(typeof result.results[0]!.createdAt).toBe('string');
    expect(result.results[0]!.createdAt).not.toBeInstanceOf(Date);
  });

  it('history_search serializes createdAt so results fit ModelMessage[] in both branches', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    await messageRepository.create(
      buildMessage(sessionId, {
        content: 'La configuración inicial del servidor usa PostgreSQL.',
        createdAt,
      }),
    );

    const fallbackTools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
    }) as Record<string, ExecutableTool>;
    const fallbackResult = await fallbackTools.history_search.execute?.({
      query: 'configuracion',
      limit: 5,
    });
    await expectValidModelMessages(fallbackResult);

    const searchTools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
      searchRepository: {
        reindexAll: vi.fn(),
        searchGlobal: vi.fn(),
        searchSessionMessages: vi.fn().mockReturnValue([
          {
            messageId: 'msg-1',
            sessionId,
            sessionTitle: 'Sesión',
            role: 'assistant',
            excerpt: '...«configuración»...',
            score: -1,
            createdAt,
          },
        ]),
      },
    }) as Record<string, ExecutableTool>;
    const searchResult = await searchTools.history_search.execute?.({
      query: 'configuracion',
      limit: 5,
    });
    await expectValidModelMessages(searchResult);
  });

  it('history_search returns empty results when the query has no searchable tokens', async () => {
    await messageRepository.create(
      buildMessage(sessionId, { content: 'Contenido con configuración' }),
    );
    const tools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
    }) as Record<string, ExecutableTool>;

    const result = (await tools.history_search.execute?.({
      query: ')))',
      limit: 8,
    })) as { count: number; results: unknown[] };

    expect(result.count).toBe(0);
    expect(result.results).toEqual([]);
  });

  it('compaction_checkpoint persists the trimmed summary in SQLite', async () => {
    const tools = createHistoryTools({
      sessionId,
      messageRepository,
      sessionRepository,
    }) as Record<string, ExecutableTool>;

    const result = await tools.compaction_checkpoint.execute?.({
      summary: '  Conservar el contexto de facturación.  ',
    });

    expect(result).toEqual({ saved: true, length: 'Conservar el contexto de facturación.'.length });
    const session = await sessionRepository.getById(sessionId);
    expect(session?.compactionCheckpoint).toBe('Conservar el contexto de facturación.');
  });
});
