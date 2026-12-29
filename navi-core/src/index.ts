import 'dotenv/config';

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createModelRouterFromEnv } from './providers/model-router.js';
import { mcpConfig } from './mcp/mcp-config.js';
import { McpToolService } from './mcp/mcp-tool-service.js';
import { ChatService } from './chat/chat-service.js';
import { CompactionService } from './chat/compaction-service.js';
import { LlmTitleGenerator } from './chat/title-generator.js';
import { createTranscriptionServiceFromEnv } from './chat/transcription-service.js';
import { SessionRunManager } from './chat/session-run-manager.js';
import { NtfyService } from './notifications/ntfy-service.js';
import { createNtfyTools, NTFY_AUTO_APPROVE_TOOLS } from './notifications/ntfy-tools.js';
import { createV1Routes } from './routes/v1/index.js';
import { requestLogger } from './middleware/request-logger.js';
import { getLogger } from './logger/logger.js';
import { masterAuth } from './middleware/auth.js';
import { createRateLimiter } from './middleware/rate-limiter.js';
import { createBodySizeLimit } from './middleware/body-size-limit.js';
import { createSecurityHeaders } from './middleware/security-headers.js';
import { createApiCors } from './middleware/cors.js';
import { bodyLimit } from 'hono/body-limit';
import { getMaxBodySize } from './config/limits.js';
import { createDb } from './db/client.js';
import { DrizzleSessionRepository } from './db/repositories/session.repository.js';
import { DrizzleMessageRepository } from './db/repositories/message.repository.js';
import { DrizzleApprovalRepository } from './db/repositories/approval.repository.js';
import { DrizzleFileRepository } from './db/repositories/file.repository.js';
import { FileStore } from './files/file-store.js';
import { DynamicSystemPromptBuilder } from './prompts/dynamic-system-prompt.js';
import { MemoryStore } from './memory/memory-store.js';
import { MemoryRepository } from './memory/memory-repository.js';
import { createMemoryTools, MEMORY_READ_ONLY_TOOLS } from './memory/memory-tools.js';
import { MemoryContextBuilder } from './memory/memory-context.js';
import { PrototypeManager } from './prototypes/prototype-manager.js';
import {
  createPrototypeTools,
  PROTOTYPE_READ_AND_SANDBOX_TOOLS,
} from './prototypes/prototype-tools.js';
import { PreviewTokenService } from './preview/preview-token.js';
import { createPreviewApp } from './preview/preview-server.js';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

const log = getLogger('server');

const modelRouter = createModelRouterFromEnv();
const { provider, modelId } = modelRouter.resolve('assistant');
const databaseUrl = process.env.DATABASE_URL ?? './data/navi.db';
const memoryDir = process.env.MEMORY_DIR ?? './data/memory';
const compactionThreshold = Number(process.env.COMPACTION_THRESHOLD ?? '30');

mkdirSync(dirname(databaseUrl), { recursive: true });
mkdirSync(memoryDir, { recursive: true });

const db = createDb(databaseUrl);
migrate(db, { migrationsFolder: './drizzle' });
log.info({ databaseUrl }, 'database migrated');

const sessionRepository = new DrizzleSessionRepository(db);
const messageRepository = new DrizzleMessageRepository(db);
const approvalRepository = new DrizzleApprovalRepository(db);
const fileStore = new FileStore();
const fileRepository = new DrizzleFileRepository(db);

const toolExecutor = new McpToolService(mcpConfig.servers);
void toolExecutor.connect();

const memoryStore = new MemoryStore(memoryDir);
const memoryRepository = new MemoryRepository(db, memoryStore);
await memoryRepository.reindexAll();
log.info({ memoryDir }, 'memory index ready');

const memoryTools = createMemoryTools(memoryRepository);
const memoryToolNames = Object.keys(memoryTools);

const workspacesDir = process.env.WORKSPACES_DIR ?? './data/workspaces';
const prototypeManager = new PrototypeManager({ workspacesDir });
const previewTokenService = new PreviewTokenService();
const prototypeTools = createPrototypeTools(prototypeManager, previewTokenService);
const prototypeToolNames = Object.keys(prototypeTools);
const ntfyService = new NtfyService();
const ntfyTools = createNtfyTools(ntfyService);
const ntfyToolNames = Object.keys(ntfyTools);
const readOnlyToolNames = new Set<string>([
  ...MEMORY_READ_ONLY_TOOLS,
  ...PROTOTYPE_READ_AND_SANDBOX_TOOLS,
  ...NTFY_AUTO_APPROVE_TOOLS,
]);

const systemPromptBuilder = new DynamicSystemPromptBuilder({
  basePrompt: process.env.AI_SYSTEM_PROMPT ?? '',
  toolExecutor,
  memoryToolNames,
  prototypeToolNames,
  ntfyToolNames,
});

const compactionService = new CompactionService({
  provider,
  modelId,
  sessionRepository,
  messageRepository,
  threshold: compactionThreshold,
});

const memoryContextBuilder = new MemoryContextBuilder({ repository: memoryRepository });

const titleGenerator = new LlmTitleGenerator({
  provider,
  modelId: process.env.TITLE_MODEL || modelId,
  sessionRepository,
  messageRepository,
  maxWords: Number(process.env.TITLE_MAX_WORDS || '6'),
});

const { service: transcriptionService, status: sttStatus } = createTranscriptionServiceFromEnv();
log.info({ provider: sttStatus.provider, model: sttStatus.model }, 'speech-to-text configured');

const runManager = new SessionRunManager();

const chatService = new ChatService({
  provider,
  modelId,
  toolExecutor,
  systemPromptBuilder,
  sessionRepository,
  messageRepository,
  approvalRepository,
  compactionService,
  titleGenerator,
  memoryTools,
  prototypeTools,
  readOnlyToolNames,
  memoryContextBuilder,
  fileStore,
  fileRepository,
  runManager,
  resolveModel: (role) => modelRouter.resolve(role),
  extraTools: ntfyTools,
  onRunNotifyFinish: async ({ sessionTitle, reason, previewText }) => {
    if (!ntfyService.isEnabled()) return;
    const title =
      reason === 'awaiting-approval'
        ? 'Navi espera tu aprobación'
        : reason === 'error'
          ? 'Error en Navi'
          : 'Navi ha terminado';
    const body = previewText ? `${sessionTitle}: ${previewText.slice(0, 240)}` : sessionTitle;
    await ntfyService.send({
      title,
      message: body,
      priority: reason === 'awaiting-approval' ? 'high' : 'default',
    });
  },
});

const app = new Hono();

app.get('/health', (c) => c.json({ status: 'ok' }));

const corsOrigins = requireEnv('CORS_ORIGINS');
const allowedOrigins = corsOrigins.split(',').map((o) => o.trim());

app.use('/api/v1/*', createApiCors(allowedOrigins));

app.use('/api/v1/*', createSecurityHeaders());

const rateLimit = createRateLimiter();
app.use('/api/v1/*', rateLimit);

const bodySizeLimit = createBodySizeLimit();
app.use('/api/v1/*', bodySizeLimit);

// Real streaming enforcement (the middleware above only checks the declared
// content-length, which chunked requests can bypass).
const maxBodySize = getMaxBodySize();
app.use(
  '/api/v1/*',
  bodyLimit({
    maxSize: maxBodySize,
    onError: (c) =>
      c.json(
        {
          error: 'Payload Too Large',
          message: `Request body exceeds the maximum size of ${maxBodySize} bytes`,
        },
        413,
      ),
  }),
);

app.use('/api/v1/*', requestLogger);
app.use('/api/v1/*', masterAuth);

app.route(
  '/api/v1',
  createV1Routes({
    chatService,
    transcriptionService,
    toolExecutor,
    sessionRepository,
    messageRepository,
    memoryRepository,
    fileStore,
    fileRepository,
    modelRouter,
    prototypeManager,
    previewTokenService,
    runManager,
    approvalRepository,
    getSttStatus: () => sttStatus,
    getNtfyStatus: () => ntfyService.getStatus(),
  }),
);

// Disable overrideGlobalObjects so Node keeps its native Web Fetch Response;
// otherwise `response instanceof Response` becomes false inside
// @huggingface/transformers, skipping ONNX caching and failing Whisper loads.
serve(
  {
    fetch: app.fetch,
    port: 3000,
    overrideGlobalObjects: false,
  },
  (info) => {
    log.info(`Server is running on http://localhost:${info.port}`);
  },
);

if (process.env.PREVIEW_ENABLED !== 'false') {
  const previewApp = createPreviewApp({
    prototypeManager,
    tokenService: previewTokenService,
  });
  const previewPort = Number(process.env.PREVIEW_PORT) || 3002;
  serve(
    {
      fetch: previewApp.fetch,
      port: previewPort,
      overrideGlobalObjects: false,
    },
    (info) => {
      log.info(
        { port: info.port, publicUrl: process.env.PREVIEW_PUBLIC_URL ?? null },
        `Preview server is running on port ${info.port}`,
      );
    },
  );
}
