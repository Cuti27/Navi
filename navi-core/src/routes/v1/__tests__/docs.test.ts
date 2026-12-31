import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createV1Routes } from '../index.js';
import type { ChatService } from '../../../chat/chat-service.js';
import type { TranscriptionService } from '../../../chat/transcription-service.js';
import type { ToolExecutor } from '../../../mcp/tool-executor.js';
import type { SessionRepository } from '../../../db/repositories/session.repository.js';
import type { MessageRepository } from '../../../db/repositories/message.repository.js';
import type { ApprovalRepository } from '../../../db/repositories/approval.repository.js';
import type { SessionRunManager } from '../../../chat/session-run-manager.js';
import type { MemoryRepository } from '../../../memory/memory-repository.js';
import type { FileStore } from '../../../files/file-store.js';
import type { FileRepository } from '../../../db/repositories/file.repository.js';
import type { ModelRouter } from '../../../providers/model-router.js';
import type { PrototypeManager } from '../../../prototypes/prototype-manager.js';
import type { PreviewTokenService } from '../../../preview/preview-token.js';
import type { UserQuestionRepository } from '../../../db/repositories/user-question.repository.js';
import type { SearchRepository } from '../../../db/repositories/search.repository.js';
import type { RewindService } from '../../../chat/rewind-service.js';
import type { SkillStore } from '../../../skills/skill-store.js';
import type { ScheduleRepository } from '../../../db/repositories/schedule.repository.js';
import type { SchedulerService } from '../../../schedules/scheduler-service.js';
import { vi } from 'vitest';

function createMockV1Options() {
  return {
    chatService: {} as ChatService,
    transcriptionService: { transcribe: vi.fn() } as unknown as TranscriptionService,
    toolExecutor: {} as ToolExecutor,
    sessionRepository: {} as SessionRepository,
    messageRepository: {} as MessageRepository,
    memoryRepository: {} as MemoryRepository,
    // Mount the file route so its OpenAPI schema is exercised.
    fileStore: {} as FileStore,
    fileRepository: {} as FileRepository,
    modelRouter: { getStatus: vi.fn() } as unknown as ModelRouter,
    prototypeManager: { list: vi.fn().mockResolvedValue([]) } as unknown as PrototypeManager,
    previewTokenService: {
      createPreviewLink: vi.fn(),
    } as unknown as PreviewTokenService,
    runManager: {} as SessionRunManager,
    approvalRepository: {} as ApprovalRepository,
    userQuestionRepository: {} as UserQuestionRepository,
    searchRepository: {} as SearchRepository,
    rewindService: {} as RewindService,
    skillStore: {} as SkillStore,
    scheduleRepository: {} as ScheduleRepository,
    schedulerService: {} as SchedulerService,
    getSttStatus: () => ({
      provider: 'disabled' as const,
      enabled: false,
      model: null,
      acceptsRawAudio: false,
    }),
    getNtfyStatus: () => ({ enabled: false, url: null, topic: null }),
  };
}

describe('Swagger docs', () => {
  let originalNodeEnv: string | undefined;

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('serves /docs in development', async () => {
    process.env.NODE_ENV = 'development';
    const app = createV1Routes(createMockV1Options());
    const res = await app.request('/docs');
    expect(res.status).toBe(200);
  });

  it('serves /openapi.json in development', async () => {
    process.env.NODE_ENV = 'development';
    const app = createV1Routes(createMockV1Options());
    const res = await app.request('/openapi.json');
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.paths['/files/:id']).toBeDefined();
    expect(doc.paths['/providers/status']).toBeDefined();
    expect(doc.paths['/chat']).toBeDefined();
    expect(doc.paths['/prototypes']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/preview-token']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/promote']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/pin']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/download']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/session']).toBeDefined();
    expect(doc.paths['/prototypes/:slug/file']).toBeDefined();
    expect(doc.paths['/prototypes/:slug']).toBeDefined();
    expect(doc.paths['/chat/:sessionId/cancel']).toBeDefined();
    expect(doc.paths['/chat/:sessionId/notify-on-finish']).toBeDefined();
    expect(doc.paths['/for-you']).toBeDefined();
    expect(doc.paths['/sessions/:id/questions']).toBeDefined();
    expect(doc.paths['/questions/:id/answer']).toBeDefined();
    expect(doc.paths['/questions/:id/dismiss']).toBeDefined();
    expect(doc.paths['/sessions/:id/mark-read']).toBeDefined();
    expect(doc.paths['/sessions/:id/artifacts']).toBeDefined();
    expect(doc.paths['/chat/:sessionId/queue']).toBeDefined();
    expect(doc.paths['/chat/:sessionId/redirect']).toBeDefined();
    expect(doc.paths['/search']).toBeDefined();
    expect(doc.paths['/sessions/:id/rewind']).toBeDefined();
    expect(doc.paths['/skills']).toBeDefined();
    expect(doc.paths['/skills/reload']).toBeDefined();
    expect(doc.paths['/schedules']).toBeDefined();
    expect(doc.paths['/schedules/:id/run-now']).toBeDefined();
    // Plain Hono routes (multipart) are not part of the OpenAPI doc.
    expect(doc.paths['/chat/transcribe']).toBeUndefined();
  });

  it('returns 404 for /docs in production', async () => {
    process.env.NODE_ENV = 'production';
    const app = createV1Routes(createMockV1Options());
    const res = await app.request('/docs');
    expect(res.status).toBe(404);
  });

  it('returns 404 for /openapi.json in production', async () => {
    process.env.NODE_ENV = 'production';
    const app = createV1Routes(createMockV1Options());
    const res = await app.request('/openapi.json');
    expect(res.status).toBe(404);
  });

  it('returns 404 when NODE_ENV is unset (treated as production by default)', async () => {
    delete process.env.NODE_ENV;
    const app = createV1Routes(createMockV1Options());
    const res = await app.request('/docs');
    expect(res.status).toBe(404);
  });
});
