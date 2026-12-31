import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ChatService } from '../chat-service.js';
import { createTestDb, type TestDb } from '../../test/setup.js';
import { buildSession, buildToolApproval } from '../../test/factories.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from '../../db/repositories/approval.repository.js';
import type { ToolExecutor } from '../../mcp/tool-executor.js';
import type { AIProvider } from '../../providers/ai-provider.js';
import type { Tool } from 'ai';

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

function createProvider(): AIProvider {
  return {
    name: 'openai',
    getModel: vi.fn().mockReturnValue({} as never),
    getConversationHeaders: vi.fn(() => ({})),
  };
}

describe('denyTools enforcement in ChatService', () => {
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let messageRepo: DrizzleMessageRepository;
  let approvalRepo: DrizzleApprovalRepository;
  let sessionId: string;
  let rawExecute: ReturnType<typeof vi.fn>;
  let isToolCallDenied: Mock<(name: string, input?: unknown) => boolean>;
  let isToolReadOnly: Mock<(name: string, input?: unknown) => boolean>;
  let toolExecutor: ToolExecutor;

  beforeEach(async () => {
    vi.clearAllMocks();
    testDb = createTestDb();
    sessionRepo = new DrizzleSessionRepository(testDb.db);
    messageRepo = new DrizzleMessageRepository(testDb.db);
    approvalRepo = new DrizzleApprovalRepository(testDb.db);
    const session = await sessionRepo.create(buildSession({ title: 'Deny tools test' }));
    sessionId = session.id;

    rawExecute = vi.fn().mockResolvedValue({ ok: true });
    isToolCallDenied = vi.fn(
      (name: string, input?: unknown) =>
        name === 'dangerous_tool' &&
        typeof input === 'object' &&
        input !== null &&
        (input as { command?: string }).command?.includes('rm -rf') === true,
    );
    isToolReadOnly = vi.fn(() => false);
    toolExecutor = {
      connect: vi.fn(),
      getActiveServices: vi.fn(() => []),
      getAvailableTools: vi.fn(() => []),
      getEnabledTools: vi.fn(async () => ({
        dangerous_tool: {
          description: 'Dangerous tool',
          inputSchema: { safeParse: () => ({ success: true }) },
          execute: rawExecute,
        } as unknown as Tool,
      })),
      setToolEnabled: vi.fn(),
      isToolReadOnly,
      isToolCallDenied,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testDb.destroy();
  });

  function createChatService() {
    return new ChatService({
      provider: createProvider(),
      modelId: 'text-model',
      toolExecutor,
      sessionRepository: sessionRepo,
      messageRepository: messageRepo,
      approvalRepository: approvalRepo,
    });
  }

  it('auto-approves denied calls with input and never invokes the underlying MCP tool', async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Listo' }]),
      responseMessages: Promise.resolve([]),
      totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
    });

    const chatService = createChatService();
    const res = await chatService.streamResponse(sessionId, 'Borra la carpeta');
    await readSseBody(res);

    expect(mockStreamText).toHaveBeenCalledTimes(1);
    const args = mockStreamText.mock.calls[0]![0] as {
      tools: Record<string, { execute: (input: unknown, options?: unknown) => Promise<unknown> }>;
      toolApproval: (entry: { toolCall: { toolName: string; input?: unknown } }) => string;
    };
    const deniedInput = { command: 'rm -rf /tmp/data' };
    const allowedInput = { command: 'ls /tmp' };

    expect(
      args.toolApproval({ toolCall: { toolName: 'dangerous_tool', input: deniedInput } }),
    ).toBe('approved');
    expect(isToolCallDenied).toHaveBeenCalledWith('dangerous_tool', deniedInput);
    expect(
      args.toolApproval({ toolCall: { toolName: 'dangerous_tool', input: allowedInput } }),
    ).toBe('user-approval');
    expect(isToolReadOnly).toHaveBeenCalledWith('dangerous_tool', allowedInput);

    const deniedResult = await args.tools.dangerous_tool.execute(deniedInput, {});
    expect(deniedResult).toEqual({
      error: 'Herramienta denegada por regla de seguridad (denyTools)',
    });
    expect(rawExecute).not.toHaveBeenCalled();

    const allowedResult = await args.tools.dangerous_tool.execute(allowedInput, {});
    expect(allowedResult).toEqual({ ok: true });
    expect(rawExecute).toHaveBeenCalledWith(allowedInput, {});
  });

  it('returns the controlled error from executeToolByName when approval tries to run a denied call', async () => {
    const approvalId = randomUUID();
    const deniedInput = { command: 'rm -rf /tmp/data' };
    await approvalRepo.create(
      buildToolApproval(sessionId, {
        id: approvalId,
        toolName: 'dangerous_tool',
        input: deniedInput as never,
      }),
    );

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncIterable([{ type: 'text-delta', text: 'Aprobado' }]),
      responseMessages: Promise.resolve([]),
      totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
    });

    const chatService = createChatService();
    const res = await chatService.streamApprovalResponse(sessionId, [
      { approvalId, approved: true },
    ]);
    await readSseBody(res);

    expect(rawExecute).not.toHaveBeenCalled();
    const history = await messageRepo.listAllBySessionChronological(sessionId);
    const toolMessage = history.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain(
      'Herramienta denegada por regla de seguridad (denyTools)',
    );
  });
});
