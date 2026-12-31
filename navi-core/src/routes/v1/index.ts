import { OpenAPIHono } from '@hono/zod-openapi';
import { swaggerUI } from '@hono/swagger-ui';
import type { ChatService } from '../../chat/chat-service.js';
import type { TranscriptionService, SttStatus } from '../../chat/transcription-service.js';
import type { ToolExecutor } from '../../mcp/tool-executor.js';
import type { SessionRepository } from '../../db/repositories/session.repository.js';
import type { MessageRepository } from '../../db/repositories/message.repository.js';
import type { ApprovalRepository } from '../../db/repositories/approval.repository.js';
import type { MemoryRepository } from '../../memory/memory-repository.js';
import type { SessionRunManager } from '../../chat/session-run-manager.js';
import type { NtfyStatus } from '../../notifications/ntfy-service.js';
import { createChatRoute } from './chat.route.js';
import { createTranscribeRoute } from './transcribe.route.js';
import { createApprovalRoute } from './approval.route.js';
import { createMcpRoute } from './mcp.route.js';
import { createSessionRoute } from './session.route.js';
import { createMemoryRoute } from './memory.route.js';
import { createFileRoute } from './file.route.js';
import type { FileStore } from '../../files/file-store.js';
import type { FileRepository } from '../../db/repositories/file.repository.js';
import type { ModelRouter } from '../../providers/model-router.js';
import { createProviderRoute } from './provider.route.js';
import type { PrototypeManager } from '../../prototypes/prototype-manager.js';
import type { PreviewTokenService } from '../../preview/preview-token.js';
import { createPrototypeRoute } from './prototype.route.js';
import type { UserQuestionRepository } from '../../db/repositories/user-question.repository.js';
import type { SearchRepository } from '../../db/repositories/search.repository.js';
import type { ScheduleRepository } from '../../db/repositories/schedule.repository.js';
import type { RewindService } from '../../chat/rewind-service.js';
import type { SkillStore } from '../../skills/skill-store.js';
import type { SchedulerService } from '../../schedules/scheduler-service.js';
import { createForYouRoute, type ForYouRouteOptions } from './for-you.route.js';
import { createArtifactsRoute, type ArtifactsRouteOptions } from './artifacts.route.js';
import { createSearchRoute } from './search.route.js';
import { createRewindRoute } from './rewind.route.js';
import { createSkillRoute } from './skill.route.js';
import { createScheduleRoute } from './schedule.route.js';

export interface V1RoutesOptions {
  chatService: ChatService;
  transcriptionService: TranscriptionService;
  toolExecutor: ToolExecutor;
  sessionRepository: SessionRepository;
  messageRepository: MessageRepository;
  memoryRepository: MemoryRepository;
  fileStore?: FileStore;
  fileRepository?: FileRepository;
  modelRouter?: ModelRouter;
  prototypeManager?: PrototypeManager;
  previewTokenService?: PreviewTokenService;
  runManager?: SessionRunManager;
  approvalRepository?: ApprovalRepository;
  userQuestionRepository?: UserQuestionRepository;
  searchRepository?: SearchRepository;
  rewindService?: RewindService;
  skillStore?: SkillStore;
  scheduleRepository?: ScheduleRepository;
  schedulerService?: SchedulerService;
  onQuestionAnswered?: ForYouRouteOptions['onQuestionAnswered'];
  listSessionPrototypes?: ArtifactsRouteOptions['listSessionPrototypes'];
  getSttStatus?: () => SttStatus;
  getNtfyStatus?: () => NtfyStatus;
}

export function createV1Routes(options: V1RoutesOptions) {
  const app = new OpenAPIHono();

  app.route('/', createChatRoute(options.chatService));
  app.route('/', createTranscribeRoute(options.transcriptionService));
  app.route('/', createApprovalRoute(options.chatService));
  app.route('/', createMcpRoute(options.toolExecutor));
  app.route(
    '/',
    createSessionRoute(options.sessionRepository, options.messageRepository, {
      runManager: options.runManager,
      approvalRepository: options.approvalRepository,
      chatService: options.chatService,
      userQuestionRepository: options.userQuestionRepository,
      modelRouter: options.modelRouter,
    }),
  );
  app.route('/', createMemoryRoute(options.memoryRepository));
  if (options.fileStore && options.fileRepository) {
    app.route(
      '/',
      createFileRoute(options.fileStore, options.fileRepository, options.sessionRepository),
    );
  }
  if (options.fileRepository) {
    app.route(
      '/',
      createArtifactsRoute({
        sessionRepository: options.sessionRepository,
        fileRepository: options.fileRepository,
        listSessionPrototypes: options.listSessionPrototypes,
      }),
    );
  }
  if (options.approvalRepository && options.userQuestionRepository) {
    app.route(
      '/',
      createForYouRoute({
        sessionRepository: options.sessionRepository,
        approvalRepository: options.approvalRepository,
        userQuestionRepository: options.userQuestionRepository,
        onQuestionAnswered: options.onQuestionAnswered,
      }),
    );
  }
  if (options.searchRepository) {
    app.route('/', createSearchRoute(options.searchRepository));
  }
  if (options.rewindService) {
    app.route('/', createRewindRoute(options.rewindService));
  }
  if (options.skillStore) {
    app.route('/', createSkillRoute(options.skillStore));
  }
  if (options.scheduleRepository) {
    app.route('/', createScheduleRoute(options.scheduleRepository, options.schedulerService));
  }
  if (options.modelRouter) {
    app.route(
      '/',
      createProviderRoute(options.modelRouter, {
        getSttStatus: options.getSttStatus,
        getNtfyStatus: options.getNtfyStatus,
      }),
    );
  }
  if (options.prototypeManager && options.previewTokenService) {
    app.route(
      '/',
      createPrototypeRoute(options.prototypeManager, options.previewTokenService, {
        sessionRepository: options.sessionRepository,
      }),
    );
  }

  if (process.env.NODE_ENV && process.env.NODE_ENV !== 'production') {
    app.doc('/openapi.json', {
      openapi: '3.0.0',
      info: {
        version: '1.0.0',
        title: 'Navi Core API',
      },
      servers: [{ url: '/api/v1' }],
    });

    app.get('/docs', swaggerUI({ url: '/api/v1/openapi.json' }));
  }

  return app;
}
