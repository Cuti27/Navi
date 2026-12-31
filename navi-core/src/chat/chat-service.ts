import { randomUUID } from 'node:crypto';
import { streamText, isStepCount, type Tool, type ModelMessage, type TextStreamPart } from 'ai';
import type { AIProvider } from '../providers/ai-provider.js';
import type { ToolExecutor } from '../mcp/tool-executor.js';
import type { SystemPromptBuilder } from '../prompts/system-prompt-builder.js';
import type { SessionRepository } from '../db/repositories/session.repository.js';
import type { MessageRepository } from '../db/repositories/message.repository.js';
import type { ApprovalRepository } from '../db/repositories/approval.repository.js';
import type { Message, NewMessage } from '../db/schema.js';
import { getLogger } from '../logger/logger.js';
import type { CompactionService } from './compaction-service.js';
import type { TitleGenerator } from './title-generator.js';
import type { FileStore } from '../files/file-store.js';
import type { FileRepository } from '../db/repositories/file.repository.js';
import type { MemoryContextBuilder } from '../memory/memory-context.js';
import { getMaxToolSteps, getStreamInactivityMs } from '../config/limits.js';
import { normalizeHistoryWindow, normalizeToolResultOutput } from './history-window.js';
import {
  SessionRunManager,
  RunConflictError,
  QueueLimitError,
  type ActiveRun,
  type DoneReason,
  type QueuedMessage,
} from './session-run-manager.js';

export interface ChatServiceOptions {
  provider: AIProvider;
  modelId: string;
  toolExecutor?: ToolExecutor;
  systemPromptBuilder?: SystemPromptBuilder;
  sessionRepository: SessionRepository;
  messageRepository: MessageRepository;
  approvalRepository: ApprovalRepository;
  compactionService?: CompactionService;
  titleGenerator?: TitleGenerator;
  memoryTools?: Record<string, Tool>;
  prototypeTools?: Record<string, Tool>;
  readOnlyToolNames?: Set<string>;
  memoryContextBuilder?: MemoryContextBuilder;
  maxHistoryMessages?: number;
  /**
   * Optional stores for generated files (image parts emitted by the model).
   * When present, `file` parts are persisted to disk + DB and forwarded to
   * the frontend via an `event: file` SSE frame.
   */
  fileStore?: FileStore;
  fileRepository?: FileRepository;
  /** Interval between SSE keepalive comments while streaming (default 10_000 ms). */
  keepaliveIntervalMs?: number;
  /** Optional shared manager for background runs (created internally if omitted). */
  runManager?: SessionRunManager;
  /** Resolves the provider/model for a role (e.g. `vision` when images are present). */
  resolveModel?: (role: 'assistant' | 'vision') => { provider: AIProvider; modelId: string };
  /** Resolves the model for a session, honoring its model override and image presence. */
  resolveSessionModel?: (opts: { modelOverride?: string | null; hasImages?: boolean }) => {
    provider: AIProvider;
    modelId: string;
  };
  /** Returns session-scoped tools merged into the model toolset and tool executor. */
  sessionToolsFactory?: (sessionId: string) => Record<string, Tool>;
  /** Additional tools merged into the tools passed to the model. */
  extraTools?: Record<string, Tool>;
  /** Called when a run with notify-on-finish enabled completes. */
  onRunNotifyFinish?: (payload: {
    sessionId: string;
    sessionTitle: string;
    reason: 'complete' | 'awaiting-approval' | 'error';
    previewText: string;
  }) => Promise<void>;
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface StreamState {
  hadError: boolean;
  lastStatus?: string;
  emittedThinking: boolean;
}

export function describeToolActivity(toolName: string, stage: 'preparing' | 'running'): string {
  switch (toolName) {
    case 'prototype_create':
      return 'Creando prototipo...';
    case 'prototype_write_files':
      return stage === 'preparing'
        ? 'Generando archivos del prototipo...'
        : 'Escribiendo archivos del prototipo...';
    case 'prototype_read_file':
      return 'Leyendo archivo del prototipo...';
    case 'prototype_list':
      return 'Listando prototipos...';
    case 'prototype_get_preview_url':
      return 'Generando enlace de preview...';
    case 'prototype_delete':
      return 'Eliminando prototipo...';
    case 'prototype_promote':
      return 'Promoviendo prototipo...';
    case 'memory_search':
    case 'memory_list':
      return 'Consultando memoria...';
    case 'memory_save':
    case 'memory_update':
      return 'Guardando en memoria...';
    default:
      return stage === 'preparing' ? `Preparando ${toolName}...` : `Ejecutando ${toolName}...`;
  }
}

function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/\b(api[_-]?key|token)\s*=\s*[^\s&"']+/gi, '$1=[REDACTED]');
}

function extractStreamErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; statusCode?: unknown; status?: unknown };
    if (typeof e.message === 'string') return e.message;
    if (typeof e.statusCode === 'number') return `status ${e.statusCode}`;
    if (typeof e.status === 'number') return `status ${e.status}`;
  }
  return error === undefined || error === null ? '' : String(error);
}

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const e = error as {
    statusCode?: unknown;
    status?: unknown;
    cause?: { statusCode?: unknown; status?: unknown };
  };
  for (const candidate of [e.statusCode, e.status, e.cause?.statusCode, e.cause?.status]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return undefined;
}

export function formatSafeStreamError(error: unknown): string {
  const rawMessage = extractStreamErrorMessage(error);
  const statusCode = extractStatusCode(error);
  const haystack = `${statusCode ?? ''} ${rawMessage}`.toLowerCase();

  if (
    statusCode === 401 ||
    haystack.includes('401') ||
    haystack.includes('api_key_expired') ||
    haystack.includes('invalid_api_key') ||
    haystack.includes('authentication_error')
  ) {
    return 'Error de autenticación con el proveedor de IA (401). Revisa AI_PROVIDER_API_KEY.';
  }
  if (statusCode === 403 || haystack.includes('403')) {
    return 'Acceso denegado por el proveedor de IA (403).';
  }
  if (statusCode === 429 || haystack.includes('429') || haystack.includes('rate_limit')) {
    return 'Límite de peticiones alcanzado en el proveedor de IA (429). Inténtalo de nuevo en unos segundos.';
  }
  if ([500, 502, 503, 504].some((code) => statusCode === code || haystack.includes(String(code)))) {
    return 'El proveedor de IA no está disponible temporalmente. Inténtalo de nuevo.';
  }
  if (haystack.includes('inactive for') || haystack.includes('timeout')) {
    return 'Tiempo de espera agotado esperando respuesta del modelo.';
  }
  if (
    haystack.includes('image_url') ||
    haystack.includes('vision') ||
    haystack.includes('multimodal') ||
    haystack.includes('does not support image') ||
    haystack.includes('unsupported image')
  ) {
    return 'El modelo actual no soporta imágenes. Configura VISION_AI_PROVIDER/VISION_AI_MODEL o un modelo multimodal.';
  }

  const clean = redactSecrets(rawMessage).replace(/\s+/g, ' ').trim();
  if (!clean) return 'Error al generar la respuesta del modelo.';
  return clean.length > 200 ? clean.slice(0, 200) : clean;
}

export interface ApprovalResponseInput {
  approvalId: string;
  approved: boolean;
  reason?: string;
}

interface SseToolResultEvent {
  toolCallId: string;
  toolName: string;
  output: unknown;
}

/**
 * Minimal shape of an executable AI SDK Tool used to run an approved tool call
 * on stream resume. Only the execute method is needed.
 */
interface ExecutableTool {
  execute?: (input: unknown, options?: unknown) => PromiseLike<unknown>;
}

const log = getLogger('chat');
const RESPONSE_PERSIST_TIMEOUT_MS = 10_000;
const USAGE_RESOLVE_TIMEOUT_MS = 1_000;

interface UsageLike {
  inputTokens?: number;
  outputTokens?: number;
}

export class ChatService {
  private readonly options: ChatServiceOptions;
  private readonly runManager: SessionRunManager;

  constructor(options: ChatServiceOptions) {
    if (Boolean(options.fileStore) !== Boolean(options.fileRepository)) {
      throw new Error('fileStore and fileRepository must be provided together');
    }
    this.options = options;
    this.runManager = options.runManager ?? new SessionRunManager();
  }

  getRunManager(): SessionRunManager {
    return this.runManager;
  }

  cancelSessionRun(sessionId: string): boolean {
    return this.runManager.cancelRun(sessionId);
  }

  setSessionNotifyOnFinish(
    sessionId: string,
    enabled: boolean,
  ): { active: boolean; notifyOnFinish: boolean } {
    return this.runManager.setNotifyOnFinish(sessionId, enabled);
  }

  getQueuedMessages(sessionId: string): QueuedMessage[] {
    return this.runManager.getQueue(sessionId);
  }

  async enqueueMessage(
    sessionId: string,
    message: string,
    attachmentIds: string[] = [],
  ): Promise<
    | { status: 202; item: QueuedMessage; count: number }
    | { status: 400 | 403 | 404 | 409 | 429; error: string }
  > {
    const session = await this.options.sessionRepository.getById(sessionId);
    if (!session) {
      return { status: 404, error: 'Session not found' };
    }
    if (!message.trim() && attachmentIds.length === 0) {
      return { status: 400, error: 'Message or attachmentIds is required' };
    }
    if (!this.runManager.getActiveRun(sessionId)) {
      return { status: 409, error: 'La sesión no tiene una respuesta en curso' };
    }
    const attachments = await this.validateAttachments(sessionId, attachmentIds);
    if (!attachments.ok) {
      return { status: attachments.status, error: attachments.error };
    }
    try {
      const item = this.runManager.enqueueMessage(sessionId, { message, attachmentIds });
      return { status: 202, item, count: this.runManager.getQueue(sessionId).length };
    } catch (error) {
      if (error instanceof QueueLimitError) {
        return { status: 429, error: error.message };
      }
      throw error;
    }
  }

  async redirectActiveRun(
    sessionId: string,
    message: string,
    attachmentIds: string[] = [],
  ): Promise<
    { status: 202; item: QueuedMessage } | { status: 400 | 403 | 404 | 409; error: string }
  > {
    const session = await this.options.sessionRepository.getById(sessionId);
    if (!session) {
      return { status: 404, error: 'Session not found' };
    }
    if (!message.trim() && attachmentIds.length === 0) {
      return { status: 400, error: 'Message or attachmentIds is required' };
    }
    if (!this.runManager.getActiveRun(sessionId)) {
      return { status: 409, error: 'La sesión no tiene una respuesta en curso' };
    }
    const attachments = await this.validateAttachments(sessionId, attachmentIds);
    if (!attachments.ok) {
      return { status: attachments.status, error: attachments.error };
    }
    const item = this.runManager.requestRedirect(sessionId, { message, attachmentIds });
    if (!item) {
      return { status: 409, error: 'La sesión no tiene una respuesta en curso' };
    }
    return { status: 202, item };
  }

  clearQueuedMessages(sessionId: string): number {
    return this.runManager.clearQueue(sessionId);
  }

  removeQueuedMessage(sessionId: string, queueId: string): boolean {
    return this.runManager.removeQueuedMessage(sessionId, queueId);
  }

  async runPromptInBackground(
    sessionId: string,
    message: string,
    options: { notifyOnFinish?: boolean } = {},
  ): Promise<{ started: boolean; queued: boolean }> {
    const session = await this.options.sessionRepository.getById(sessionId);
    if (!session) {
      return { started: false, queued: false };
    }
    if (this.runManager.getActiveRun(sessionId)) {
      const enqueued = await this.enqueueMessage(sessionId, message);
      if (enqueued.status === 202) {
        return { started: false, queued: true };
      }
      return { started: false, queued: false };
    }
    const response = await this.streamResponse(sessionId, message);
    if (response.status !== 200) {
      if (response.status === 409) {
        const enqueued = await this.enqueueMessage(sessionId, message);
        if (enqueued.status === 202) {
          return { started: false, queued: true };
        }
      }
      return { started: false, queued: false };
    }
    if (options.notifyOnFinish) {
      this.runManager.setNotifyOnFinish(sessionId, true);
    }
    await response.body?.cancel().catch(() => {});
    return { started: true, queued: false };
  }

  async streamActiveRun(sessionId: string): Promise<Response> {
    return new Response(this.runManager.subscribe(sessionId, { replay: true }), {
      headers: SSE_HEADERS,
    });
  }

  /**
   * Generates a streaming response for a user message within a session.
   *
   * The flow:
   * 1. Validates the session exists.
   * 2. Loads the last N messages from history.
   * 3. Persists the user message.
   * 4. Calls streamText with dynamic system prompt + history + tools.
   * 5. If the LLM generates tool calls, emits approval events and pauses.
   * 6. Upon stream completion, persists the SDK responseMessages.
   */
  async streamResponse(
    sessionId: string,
    userMessage: string,
    cancelPendingApprovals = false,
    attachmentIds: string[] = [],
  ): Promise<Response> {
    const { sessionRepository, messageRepository, approvalRepository } = this.options;

    const session = await sessionRepository.getById(sessionId);
    if (!session) {
      return jsonResponse({ error: 'Session not found' }, 404);
    }

    if (this.runManager.getActiveRun(sessionId)) {
      return jsonResponse({ error: 'La sesión ya tiene una respuesta en curso' }, 409);
    }

    const attachmentResult = await this.validateAttachments(sessionId, attachmentIds);
    if (!attachmentResult.ok) {
      return jsonResponse({ error: attachmentResult.error }, attachmentResult.status);
    }
    const attachedFiles = attachmentResult.attachedFiles;

    // If the user starts a new message while tool approvals are pending,
    // deny them and record the tools as cancelled. This keeps the message
    // history valid for the LLM.
    if (cancelPendingApprovals && approvalRepository) {
      await this.denyAllPendingApprovals(sessionId, approvalRepository, messageRepository);
    }

    // Guard against race conditions where the user sends a new message
    // before the previous tool results were recorded. Without this, the
    // provider receives an assistant message with tool_calls but no
    // matching tool results, which causes a 400 invalid_request_error.
    await this.sanitizeHangingToolCalls(sessionId, messageRepository);

    const parts = [
      ...(userMessage ? [{ type: 'text' as const, text: userMessage }] : []),
      ...attachedFiles.map((file) => ({
        type: 'file' as const,
        id: file.id,
        mediaType: file.mediaType,
      })),
    ];

    await messageRepository.create({
      id: randomUUID(),
      sessionId,
      role: 'user',
      content: userMessage,
      ...(attachedFiles.length > 0 ? { parts: parts as unknown as NewMessage['parts'] } : {}),
    });

    let run: ActiveRun;
    try {
      run = this.runManager.startRun(sessionId);
    } catch (err) {
      if (err instanceof RunConflictError) {
        return jsonResponse({ error: err.message }, 409);
      }
      throw err;
    }

    void this.executeRunInBackground(sessionId, run, [], {
      userMessage,
      runTitleAndCompaction: true,
    });

    return new Response(this.runManager.subscribe(sessionId, { replay: true }), {
      headers: SSE_HEADERS,
    });
  }

  private async validateAttachments(
    sessionId: string,
    attachmentIds: string[],
  ): Promise<
    | { ok: true; attachedFiles: Array<{ id: string; mediaType: string }> }
    | { ok: false; status: 400 | 403 | 404; error: string }
  > {
    const { fileRepository, fileStore } = this.options;
    const attachedFiles: Array<{ id: string; mediaType: string }> = [];
    if (attachmentIds.length === 0) {
      return { ok: true, attachedFiles };
    }
    if (!fileRepository || !fileStore) {
      return {
        ok: false,
        status: 400,
        error: 'Los adjuntos no están disponibles en esta configuración',
      };
    }
    for (const id of attachmentIds) {
      const file = await fileRepository.getById(id);
      if (!file) {
        return { ok: false, status: 404, error: 'File not found' };
      }
      if (file.sessionId !== sessionId) {
        return { ok: false, status: 403, error: 'File does not belong to this session' };
      }
      attachedFiles.push({ id: file.id, mediaType: file.mediaType });
    }
    return { ok: true, attachedFiles };
  }

  private async persistUserMessage(
    sessionId: string,
    message: string,
    attachmentIds: string[] = [],
  ): Promise<void> {
    const parts = [
      ...(message ? [{ type: 'text' as const, text: message }] : []),
      ...(
        await this.validateAttachments(sessionId, attachmentIds).then((result) => {
          if (result.ok) return result.attachedFiles;
          log.warn(
            { sessionId, error: result.error },
            'queued attachments are no longer valid, persisting text only',
          );
          return [];
        })
      ).map((file) => ({
        type: 'file' as const,
        id: file.id,
        mediaType: file.mediaType,
      })),
    ];
    const hasFiles = parts.some((part) => part.type === 'file');
    await this.options.messageRepository.create({
      id: randomUUID(),
      sessionId,
      role: 'user',
      content: message,
      ...(hasFiles ? { parts: parts as unknown as NewMessage['parts'] } : {}),
    });
  }

  private async denyAllPendingApprovals(
    sessionId: string,
    approvalRepository: ApprovalRepository,
    messageRepository: MessageRepository,
  ): Promise<void> {
    const pending = await approvalRepository.listPendingBySession(sessionId);
    if (pending.length === 0) return;

    for (const approval of pending) {
      await approvalRepository.updateStatus(approval.id, 'denied', 'Usuario canceló la acción');
    }

    await this.injectToolResultErrors(
      sessionId,
      pending.map((approval) => ({
        toolCallId: approval.toolCallId,
        toolName: approval.toolName,
      })),
      messageRepository,
      'Usuario canceló la acción',
    );

    log.info({ sessionId, count: pending.length }, 'pending approvals denied by new user message');
  }

  private async sanitizeHangingToolCalls(
    sessionId: string,
    messageRepository: MessageRepository,
    excludeToolCallIds?: Set<string>,
  ): Promise<void> {
    const history = await messageRepository.listAllBySessionChronological(sessionId);
    const unresolved = this.findUnresolvedToolCalls(history, excludeToolCallIds);
    if (unresolved.length === 0) return;

    log.warn({ sessionId, count: unresolved.length }, 'sanitizing hanging tool calls');
    await this.injectToolResultErrors(
      sessionId,
      unresolved,
      messageRepository,
      'La llamada a la herramienta fue interrumpida por un nuevo mensaje',
    );
  }

  private findUnresolvedToolCalls(
    history: Message[],
    excludeToolCallIds?: Set<string>,
  ): Array<{ toolCallId: string; toolName: string }> {
    const resolvedIds = new Set<string>();
    const seen: Array<{ toolCallId: string; toolName: string }> = [];
    const seenIds = new Set<string>();

    const addCall = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const tc = raw as {
        toolCallId?: string;
        id?: string;
        toolName?: string;
        name?: string;
        providerExecuted?: boolean;
      };
      if (tc.providerExecuted === true) return;
      const toolCallId = tc.toolCallId ?? tc.id;
      if (!toolCallId || seenIds.has(toolCallId)) return;
      seenIds.add(toolCallId);
      seen.push({ toolCallId, toolName: tc.toolName ?? tc.name ?? 'unknown' });
    };

    for (const message of history) {
      if (message.role === 'assistant') {
        if (Array.isArray(message.toolCalls)) {
          for (const toolCall of message.toolCalls) addCall(toolCall);
        }
        if (Array.isArray(message.parts)) {
          for (const part of message.parts) {
            if (
              part &&
              typeof part === 'object' &&
              (part as { type?: unknown }).type === 'tool-call'
            ) {
              addCall(part);
            }
          }
        }
      }

      if (message.role === 'tool') {
        const parts = Array.isArray(message.parts)
          ? message.parts
          : parseToolContentParts(message.content);
        if (!parts) continue;
        for (const part of parts) {
          const p = part as { toolCallId?: string; type?: unknown };
          if (p?.toolCallId && p.type === 'tool-result') {
            resolvedIds.add(p.toolCallId);
          }
        }
      }
    }

    return seen.filter(
      (toolCall) =>
        !resolvedIds.has(toolCall.toolCallId) && !excludeToolCallIds?.has(toolCall.toolCallId),
    );
  }

  private async injectToolResultErrors(
    sessionId: string,
    toolCalls: Array<{ toolCallId: string; toolName: string }>,
    messageRepository: MessageRepository,
    reason: string,
  ): Promise<void> {
    if (toolCalls.length === 0) return;

    const parts = toolCalls.map((toolCall) => ({
      type: 'tool-result' as const,
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      output: { type: 'json' as const, value: { error: reason } },
    }));

    await messageRepository.create({
      id: randomUUID(),
      sessionId,
      role: 'tool',
      content: JSON.stringify(parts),
      parts: parts as unknown as NewMessage['parts'],
    });
  }

  /**
   * Executes a named tool (MCP or memory) with the given input and returns
   * its output. Used to produce a real tool-result when resuming a stream
   * after a user approves a tool call.
   */
  private async executeToolByName(
    sessionId: string,
    name: string,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const { toolExecutor, memoryTools, prototypeTools } = this.options;
    if (toolExecutor?.isToolCallDenied?.(name, input)) {
      log.warn({ sessionId, tool: name }, 'tool call denied by denyTools rule');
      return { error: 'Herramienta denegada por regla de seguridad (denyTools)' };
    }
    const enabledTools = (await toolExecutor?.getEnabledTools()) ?? {};
    const sessionTools = this.options.sessionToolsFactory?.(sessionId) ?? {};
    const tool =
      enabledTools[name] ?? memoryTools?.[name] ?? prototypeTools?.[name] ?? sessionTools[name];
    if (!tool) {
      throw new Error(`Tool "${name}" not found`);
    }
    const executable = tool as unknown as ExecutableTool;
    if (typeof executable.execute !== 'function') {
      throw new Error(`Tool "${name}" is not executable`);
    }
    return await executable.execute(input, { toolCallId, toolName: name });
  }

  /**
   * Lists pending tool approvals for a session. Useful for the frontend
   * to recover its state after a reconnection or server restart.
   */
  async listPendingApprovals(sessionId: string) {
    return this.options.approvalRepository.listPendingBySession(sessionId);
  }

  /**
   * Resumes generation after the user responds to one or more
   * tool approval requests.
   */

  async streamApprovalResponse(
    sessionId: string,
    responses: ApprovalResponseInput[],
  ): Promise<Response> {
    const { sessionRepository, approvalRepository, messageRepository } = this.options;

    const session = await sessionRepository.getById(sessionId);
    if (!session) {
      return new Response(JSON.stringify({ error: 'Session not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (responses.length === 0) {
      return new Response(JSON.stringify({ error: 'No approval responses provided' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const pendingBefore = await approvalRepository.listPendingBySession(sessionId);
    const providedIds = new Set(responses.map((r) => r.approvalId));
    const missingPending = pendingBefore.filter((a) => !providedIds.has(a.id));
    if (missingPending.length > 0) {
      return new Response(
        JSON.stringify({
          error: 'All pending tool approvals must be answered in the same request',
          missingApprovalIds: missingPending.map((a) => a.id),
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const validatedResponses: Array<{
      response: ApprovalResponseInput;
      approval: NonNullable<Awaited<ReturnType<ApprovalRepository['getById']>>>;
    }> = [];
    for (const response of responses) {
      const approval = await approvalRepository.getById(response.approvalId);
      if (!approval || approval.sessionId !== sessionId) {
        return new Response(
          JSON.stringify({ error: `Approval not found: ${response.approvalId}` }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (approval.status !== 'pending') {
        return new Response(
          JSON.stringify({
            error: `Approval ${response.approvalId} is already ${approval.status}`,
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      validatedResponses.push({ response, approval });
    }

    if (this.runManager.getActiveRun(sessionId)) {
      return new Response(JSON.stringify({ error: 'La sesión ya tiene una respuesta en curso' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const toolResultParts: Array<{
      type: 'tool-result';
      toolCallId: string;
      toolName: string;
      output: unknown;
    }> = [];
    const approvalToolResultEvents: SseToolResultEvent[] = [];

    for (const { response, approval } of validatedResponses) {
      await approvalRepository.updateStatus(
        response.approvalId,
        response.approved ? 'approved' : 'denied',
        response.reason,
      );

      // Build a real tool-result for the pending tool call so the SDK can
      // correlate it with the assistant tool-call on resume. Persisting a
      // bare tool-approval-response leaves the tool-call unresolved and
      // the SDK throws MissingToolResultsError on the next streamText.
      if (response.approved) {
        let output: unknown;
        try {
          output = await this.executeToolByName(
            sessionId,
            approval.toolName,
            approval.input,
            approval.toolCallId,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          log.error(
            { tool: approval.toolName, approvalId: response.approvalId, err: message },
            'tool execution failed after approval',
          );
          output = { error: 'La herramienta falló al ejecutarse tras la aprobación' };
        }
        // The SDK requires tool-result output to be a typed part
        // ({ type: "json", value }) rather than a bare value.
        const typedOutput = { type: 'json' as const, value: output };
        toolResultParts.push({
          type: 'tool-result',
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          output: typedOutput,
        });
        approvalToolResultEvents.push({
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          output: typedOutput,
        });
      } else {
        toolResultParts.push({
          type: 'tool-result',
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          output: {
            type: 'json',
            value: { error: response.reason ?? 'Usuario denegó la acción' },
          },
        });
      }
    }

    const answeredToolCallIds = new Set(toolResultParts.map((part) => part.toolCallId));
    await this.sanitizeHangingToolCalls(sessionId, messageRepository, answeredToolCallIds);

    await messageRepository.create({
      id: randomUUID(),
      sessionId,
      role: 'tool',
      content: JSON.stringify(toolResultParts),
      parts: toolResultParts as unknown as NewMessage['parts'],
    });

    log.info(
      { sessionId, responsesCount: responses.length },
      'approval responses recorded, resuming stream',
    );

    let run: ActiveRun;
    try {
      run = this.runManager.startRun(sessionId);
    } catch (err) {
      if (err instanceof RunConflictError) {
        return jsonResponse({ error: err.message }, 409);
      }
      throw err;
    }

    void this.executeRunInBackground(sessionId, run, approvalToolResultEvents);
    return new Response(this.runManager.subscribe(sessionId, { replay: true }), {
      headers: SSE_HEADERS,
    });
  }

  private async buildContext(sessionId: string): Promise<{
    system: string;
    messages: ModelMessage[];
    hasImages: boolean;
    modelOverride: string | null;
  }> {
    const {
      messageRepository,
      sessionRepository,
      maxHistoryMessages = 20,
      memoryContextBuilder,
    } = this.options;

    const session = await sessionRepository.getById(sessionId);
    const historyMessages = await messageRepository.listBySessionChronological(
      sessionId,
      maxHistoryMessages,
    );
    const normalizedHistory = normalizeHistoryWindow(historyMessages);
    const coreMessages = await this.buildMessages(normalizedHistory);

    const systemParts: string[] = [];

    if (session?.contextSummary) {
      systemParts.push(`## Resumen previo de la conversación\n\n${session.contextSummary}`);
    }

    if (memoryContextBuilder) {
      const lastUserMessage = [...historyMessages].reverse().find((m) => m.role === 'user');
      if (lastUserMessage) {
        const memoryContext = await memoryContextBuilder.build(lastUserMessage.content);
        if (memoryContext) {
          systemParts.push(memoryContext);
        }
      }
    }

    const lastUserCoreMessage = [...coreMessages].reverse().find((m) => m.role === 'user');
    const hasImages =
      Array.isArray(lastUserCoreMessage?.content) &&
      lastUserCoreMessage.content.some(
        (part) =>
          typeof part === 'object' &&
          part !== null &&
          (part as { type?: unknown }).type === 'image',
      );

    return {
      system: systemParts.join('\n\n'),
      messages: coreMessages,
      hasImages,
      modelOverride: session?.modelOverride ?? null,
    };
  }

  private async executeRunInBackground(
    sessionId: string,
    run: ActiveRun,
    approvalToolResults: SseToolResultEvent[] = [],
    options: { userMessage?: string; runTitleAndCompaction?: boolean } = {},
  ): Promise<void> {
    for (const event of approvalToolResults) {
      this.runManager.emitFrame(sessionId, 'tool-result', event);
    }

    let doneReason: DoneReason = 'complete';
    let pendingCount = 0;
    let firstTurn = true;

    while (true) {
      let responseMessages: PromiseLike<ModelMessage[]> | undefined;
      let emittedFiles: Array<{ id: string; mediaType: string }> = [];
      let totalUsage: PromiseLike<UsageLike> | undefined;
      let modelId = this.options.modelId;
      doneReason = 'complete';
      pendingCount = 0;

      try {
        if (firstTurn && options.runTitleAndCompaction) {
          void this.options.titleGenerator
            ?.generateAndUpdate(sessionId, options.userMessage ?? '')
            .catch((err) => log.error({ err, sessionId }, 'title generation failed'));
          await this.options.compactionService?.checkAndCompact(sessionId);
        }

        const context = await this.buildContext(sessionId);
        const runResult = await this.runStream(sessionId, context, run);
        responseMessages = runResult.responseMessages;
        emittedFiles = runResult.emittedFiles;
        pendingCount = runResult.pendingCount;
        doneReason = runResult.doneReason;
        totalUsage = runResult.totalUsage;
        modelId = runResult.modelId;

        if (run.abortController.signal.aborted) {
          if (run.abortController.signal.reason === 'user_redirected') {
            void Promise.resolve(responseMessages).catch(() => {});
            await this.denyAllPendingApprovals(
              sessionId,
              this.options.approvalRepository,
              this.options.messageRepository,
            ).catch((err) => log.warn({ err, sessionId }, 'failed to deny approvals on redirect'));
            await this.sanitizeHangingToolCalls(sessionId, this.options.messageRepository).catch(
              (err) =>
                log.warn({ err, sessionId }, 'failed to sanitize hanging calls after redirect'),
            );
            const nextItem = this.runManager.shiftQueue(sessionId);
            if (nextItem && (await this.prepareNextQueuedTurn(sessionId, nextItem))) {
              firstTurn = false;
              continue;
            }
            doneReason = 'cancelled';
            break;
          }
          doneReason = 'cancelled';
          void Promise.resolve(responseMessages).catch(() => {});
          await this.sanitizeHangingToolCalls(sessionId, this.options.messageRepository).catch(
            (err) => log.warn({ err, sessionId }, 'failed to sanitize hanging calls after cancel'),
          );
          break;
        } else if (doneReason === 'error') {
          // Do not block the done frame waiting 10s for responseMessages when
          // the provider errored or timed out. Attach a catch so a rejecting
          // SDK promise never becomes an UnhandledPromiseRejection.
          void Promise.resolve(responseMessages).catch(() => {});
          break;
        }

        log.info('runStream completed, persisting response before done');
        await this.persistResponseMessagesBeforeDone(sessionId, {
          responseMessages: responseMessages as PromiseLike<ModelMessage[]>,
          emittedFiles,
        });
        await this.recordUsage(sessionId, totalUsage, modelId);

        if (doneReason === 'awaiting-approval') {
          break;
        }

        const nextItem = this.runManager.shiftQueue(sessionId);
        if (!nextItem) {
          break;
        }
        if (!(await this.prepareNextQueuedTurn(sessionId, nextItem))) {
          doneReason = 'cancelled';
          break;
        }
        firstTurn = false;
        continue;
      } catch (error) {
        if (run.abortController.signal.aborted) {
          if (responseMessages) void Promise.resolve(responseMessages).catch(() => {});
          if (run.abortController.signal.reason === 'user_redirected') {
            await this.denyAllPendingApprovals(
              sessionId,
              this.options.approvalRepository,
              this.options.messageRepository,
            ).catch((err) => log.warn({ err, sessionId }, 'failed to deny approvals on redirect'));
            await this.sanitizeHangingToolCalls(sessionId, this.options.messageRepository).catch(
              (err) =>
                log.warn({ err, sessionId }, 'failed to sanitize hanging calls after redirect'),
            );
            const nextItem = this.runManager.shiftQueue(sessionId);
            if (nextItem && (await this.prepareNextQueuedTurn(sessionId, nextItem))) {
              firstTurn = false;
              continue;
            }
          } else {
            await this.sanitizeHangingToolCalls(sessionId, this.options.messageRepository).catch(
              (err) =>
                log.warn({ err, sessionId }, 'failed to sanitize hanging calls after cancel'),
            );
          }
          doneReason = 'cancelled';
          break;
        }
        doneReason = 'error';
        log.error({ err: error }, 'stream failed');
        this.runManager.emitFrame(sessionId, 'error', {
          message: formatSafeStreamError(error),
        });
        if (responseMessages) void Promise.resolve(responseMessages).catch(() => {});
        break;
      }
    }

    const { notifyOnFinish, accumulatedText } = this.runManager.finishRun(
      sessionId,
      doneReason,
      pendingCount,
    );

    if (notifyOnFinish && doneReason !== 'cancelled' && this.options.onRunNotifyFinish) {
      void this.notifyRunFinished(sessionId, doneReason, accumulatedText);
    }
  }

  private async prepareNextQueuedTurn(sessionId: string, item: QueuedMessage): Promise<boolean> {
    await this.persistUserMessage(sessionId, item.message, item.attachmentIds);
    if (!this.runManager.resetAbortForNextTurn(sessionId)) {
      return false;
    }
    this.runManager.emitFrame(sessionId, 'queued-message-started', {
      id: item.id,
      message: item.message,
      attachmentIds: item.attachmentIds,
    });
    return true;
  }

  private async resolveTotalUsage(
    totalUsage: PromiseLike<UsageLike> | undefined,
  ): Promise<UsageLike | undefined> {
    if (!totalUsage) return undefined;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race<UsageLike | undefined>([
        Promise.resolve(totalUsage).catch(() => undefined),
        new Promise<undefined>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(undefined), USAGE_RESOLVE_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  private async recordUsage(
    sessionId: string,
    totalUsage: PromiseLike<UsageLike> | undefined,
    modelId: string,
  ): Promise<void> {
    const usage = await this.resolveTotalUsage(totalUsage);
    if (!usage) return;
    const inputTokens =
      typeof usage.inputTokens === 'number' && Number.isFinite(usage.inputTokens)
        ? Math.max(0, Math.floor(usage.inputTokens))
        : 0;
    const outputTokens =
      typeof usage.outputTokens === 'number' && Number.isFinite(usage.outputTokens)
        ? Math.max(0, Math.floor(usage.outputTokens))
        : 0;
    if (inputTokens <= 0 && outputTokens <= 0) return;
    try {
      await this.options.sessionRepository.incrementTokens(sessionId, inputTokens, outputTokens);
      const session = await this.options.sessionRepository.getById(sessionId);
      this.runManager.emitFrame(sessionId, 'usage', {
        inputTokens,
        outputTokens,
        totalInputTokens: session?.totalInputTokens ?? inputTokens,
        totalOutputTokens: session?.totalOutputTokens ?? outputTokens,
        modelId,
      });
    } catch (err) {
      log.warn({ err, sessionId }, 'failed to persist token usage');
    }
  }

  private async notifyRunFinished(
    sessionId: string,
    reason: 'complete' | 'awaiting-approval' | 'error',
    accumulatedText: string,
  ): Promise<void> {
    try {
      const session = await this.options.sessionRepository.getById(sessionId);
      await this.options.onRunNotifyFinish?.({
        sessionId,
        sessionTitle: session?.title ?? '',
        reason,
        previewText: accumulatedText.trim().slice(0, 200),
      });
    } catch (err) {
      log.warn({ err, sessionId }, 'notify on finish failed');
    }
  }

  /**
   * Persists responseMessages before the `event: done` frame. If the provider
   * promise rejects or takes longer than the bounded timeout we log the error
   * and still close the SSE stream so the client is never hung. This closes
   * the race where the frontend approves a pending tool call before the
   * assistant tool-call message exists in SQLite.
   */
  private async persistResponseMessagesBeforeDone(
    sessionId: string,
    runResult: {
      responseMessages: PromiseLike<ModelMessage[]>;
      emittedFiles: Array<{ id: string; mediaType: string }>;
    },
  ): Promise<void> {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const responseMessages = await Promise.race([
        runResult.responseMessages,
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () =>
              reject(new Error(`responseMessages timeout after ${RESPONSE_PERSIST_TIMEOUT_MS}ms`)),
            RESPONSE_PERSIST_TIMEOUT_MS,
          );
        }),
      ]);
      await this.persistResponseMessages(sessionId, responseMessages, runResult.emittedFiles);
      log.info('response messages persisted');
    } catch (err) {
      log.error({ err, sessionId }, 'failed to persist response messages before done');
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  private async runStream(
    sessionId: string,
    context: {
      system: string;
      messages: ModelMessage[];
      hasImages: boolean;
      modelOverride?: string | null;
    },
    run: ActiveRun,
  ): Promise<{
    responseMessages: PromiseLike<ModelMessage[]>;
    emittedFiles: Array<{ id: string; mediaType: string }>;
    doneReason: 'awaiting-approval' | 'complete' | 'error';
    pendingCount: number;
    totalUsage: PromiseLike<UsageLike> | undefined;
    modelId: string;
  }> {
    const {
      toolExecutor,
      systemPromptBuilder,
      approvalRepository,
      memoryTools,
      prototypeTools,
      extraTools,
      readOnlyToolNames,
    } = this.options;

    let provider = this.options.provider;
    let modelId = this.options.modelId;
    const sessionModel = this.options.resolveSessionModel?.({
      modelOverride: context.modelOverride ?? null,
      hasImages: context.hasImages,
    });
    if (sessionModel) {
      provider = sessionModel.provider;
      modelId = sessionModel.modelId;
    } else if (context.hasImages) {
      const resolved = this.options.resolveModel?.('vision') ?? { provider, modelId };
      provider = resolved.provider;
      modelId = resolved.modelId;
    }

    const rawMcpTools = (await toolExecutor?.getEnabledTools()) ?? {};
    const mcpTools: Record<string, Tool> = {};
    for (const [toolName, tool] of Object.entries(rawMcpTools)) {
      const executable = tool as unknown as ExecutableTool;
      const rawExecute = executable.execute;
      if (typeof rawExecute !== 'function') {
        mcpTools[toolName] = tool;
        continue;
      }
      mcpTools[toolName] = {
        ...tool,
        execute: async (input: unknown, options?: unknown) => {
          if (toolExecutor?.isToolCallDenied?.(toolName, input)) {
            log.warn({ sessionId, tool: toolName }, 'tool execution blocked by denyTools rule');
            return { error: 'Herramienta denegada por regla de seguridad (denyTools)' };
          }
          return await rawExecute.call(tool, input, options);
        },
      } as unknown as Tool;
    }
    const sessionTools = this.options.sessionToolsFactory?.(sessionId) ?? {};
    const tools: Record<string, Tool> = {
      ...mcpTools,
      ...(memoryTools ?? {}),
      ...(prototypeTools ?? {}),
      ...sessionTools,
      ...(extraTools ?? {}),
    };
    const toolsNames = Object.keys(tools);

    log.info({ toolsCount: toolsNames.length }, 'tools passed to LLM');
    log.debug({ toolsNames }, 'enabled tools');

    const systemParts = [systemPromptBuilder?.build(), context.system].filter(Boolean);
    const system = systemParts.join('\n\n');

    // The manager replays the initial "Pensando..." status to every new
    // subscriber, so seed the dedupe key with it to avoid a duplicate frame.
    const streamState: StreamState = {
      hadError: false,
      emittedThinking: false,
      lastStatus: JSON.stringify({ phase: 'thinking', message: 'Pensando...' }),
    };
    const emitStatus = (status: { phase: string; message: string; toolName?: string }) => {
      const payload = status.toolName
        ? { phase: status.phase, message: status.message, toolName: status.toolName }
        : { phase: status.phase, message: status.message };
      const key = JSON.stringify(payload);
      if (streamState.lastStatus === key) return;
      streamState.lastStatus = key;
      this.runManager.emitFrame(sessionId, 'status', payload);
    };

    // Dedicated AbortController for this streamText call so an inactivity
    // timeout can cancel the SDK stream without cancelling the whole run.
    const streamAbortController = new AbortController();
    const runSignal = run.abortController.signal;
    const onRunAbort = () => streamAbortController.abort(runSignal.reason);
    if (runSignal.aborted) {
      streamAbortController.abort(runSignal.reason);
    } else {
      runSignal.addEventListener('abort', onRunAbort, { once: true });
    }

    const result = streamText({
      model: provider.getModel(modelId),
      headers: provider.getConversationHeaders?.(sessionId),
      system,
      messages: context.messages,
      tools,
      abortSignal: streamAbortController.signal,
      stopWhen: isStepCount(getMaxToolSteps()),
      toolApproval: ({ toolCall }) => {
        if (toolExecutor?.isToolCallDenied?.(toolCall.toolName, toolCall.input)) {
          log.debug(
            { tool: toolCall.toolName },
            'auto-approving denied tool call so wrapper returns controlled error',
          );
          return 'approved';
        }
        if (
          toolExecutor?.isToolReadOnly(toolCall.toolName, toolCall.input) ||
          readOnlyToolNames?.has(toolCall.toolName)
        ) {
          log.debug({ tool: toolCall.toolName }, 'auto-approving read-only tool');
          return 'approved';
        }
        log.debug({ tool: toolCall.toolName }, 'requesting user approval');
        return 'user-approval';
      },
      onStepStart: ({ stepNumber }) => {
        log.debug({ stepNumber }, 'step started');
        if (stepNumber > 0) {
          emitStatus({ phase: 'thinking', message: 'Pensando...' });
        }
      },
      onStepEnd: ({ stepNumber, finishReason, text, toolCalls, toolResults }) => {
        const textLength = text.length;
        log.info({ stepNumber, finishReason, textLength }, 'step finished');

        if (toolCalls && toolCalls.length > 0) {
          log.info(
            {
              toolCalls: toolCalls.map((tc) =>
                typeof tc.toolName === 'string' ? tc.toolName : 'unknown',
              ),
            },
            'tool calls generated',
          );
        }

        if (toolResults && toolResults.length > 0) {
          log.debug(
            {
              toolResults: toolResults.map((tr) =>
                typeof tr.toolName === 'string' ? tr.toolName : 'unknown',
              ),
            },
            'tool results received',
          );
        }
      },
      onToolExecutionStart: ({ toolCall }) => {
        log.info({ tool: toolCall.toolName }, 'executing tool');
        log.debug({ tool: toolCall.toolName, input: toolCall.input }, 'tool input');
      },
      onToolExecutionEnd: ({ toolCall, toolExecutionMs, toolOutput }) => {
        log.info(
          { tool: toolCall.toolName, durationMs: toolExecutionMs },
          'tool execution finished',
        );
        log.debug({ tool: toolCall.toolName, output: toolOutput }, 'tool result');
      },
      onError: ({ error }) => {
        log.error({ err: error }, 'stream error');
      },
    });
    const totalUsage = (result as { totalUsage?: PromiseLike<UsageLike> }).totalUsage;

    const pendingApprovals: Array<{
      id: string;
      sessionId: string;
      toolCallId: string;
      toolName: string;
      input: unknown;
      description: string;
      signature?: string;
    }> = [];

    const emittedFiles: Array<{ id: string; mediaType: string }> = [];

    const iterator = result.fullStream[Symbol.asyncIterator]();
    const inactivityMs = getStreamInactivityMs();
    const keepaliveTimer = setInterval(() => {
      try {
        this.runManager.emitRaw(sessionId, ': keepalive\n\n');
      } catch {
        clearInterval(keepaliveTimer);
      }
    }, this.options.keepaliveIntervalMs ?? 10_000);
    let chunkCount = 0;
    const signal = run.abortController.signal;
    let abortListener: (() => void) | undefined;
    const abortPromise = new Promise<'aborted'>((resolve) => {
      if (signal.aborted) {
        resolve('aborted');
        return;
      }
      abortListener = () => resolve('aborted');
      signal.addEventListener('abort', abortListener, { once: true });
    });
    log.info('starting fullStream consumption');
    try {
      while (true) {
        if (signal.aborted) {
          await iterator.return?.().catch(() => {});
          break;
        }
        let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
        let timeoutPromise: Promise<never> | undefined;
        if (inactivityMs > 0) {
          timeoutPromise = new Promise<never>((_, reject) => {
            inactivityTimer = setTimeout(() => {
              // Abort the dedicated streamText signal first so the SDK does
              // not keep running in the background after we give up.
              streamAbortController.abort('inactivity_timeout');
              reject(new Error(`fullStream inactive for ${inactivityMs}ms`));
            }, inactivityMs);
          });
        }
        let next: IteratorResult<TextStreamPart<Record<string, Tool>>, unknown>;
        try {
          type StreamRaceOutcome =
            | {
                kind: 'next';
                value: IteratorResult<TextStreamPart<Record<string, Tool>>, unknown>;
              }
            | { kind: 'abort' };
          const racers: Array<Promise<StreamRaceOutcome>> = [
            iterator.next().then((value): StreamRaceOutcome => ({ kind: 'next', value })),
            abortPromise.then((): StreamRaceOutcome => ({ kind: 'abort' })),
          ];
          if (timeoutPromise) racers.push(timeoutPromise);
          const outcome = await Promise.race(racers);
          if (outcome.kind === 'abort') {
            await iterator.return?.().catch(() => {});
            break;
          }
          next = outcome.value;
        } catch (err) {
          if (signal.aborted) {
            await iterator.return?.().catch(() => {});
            break;
          }
          log.warn({ err, chunkCount }, 'fullStream inactivity timeout, closing stream');
          await iterator.return?.().catch(() => {});
          streamState.hadError = true;
          this.runManager.emitFrame(sessionId, 'error', {
            message: 'Tiempo de espera agotado esperando respuesta del modelo.',
          });
          break;
        } finally {
          if (inactivityTimer) clearTimeout(inactivityTimer);
        }
        if (next.done) {
          log.info({ chunkCount }, 'fullStream iterator done');
          break;
        }
        chunkCount++;
        await this.handleStreamPart(
          next.value,
          sessionId,
          pendingApprovals,
          emittedFiles,
          streamState,
          emitStatus,
        );
      }
    } finally {
      if (abortListener) signal.removeEventListener('abort', abortListener);
      runSignal.removeEventListener('abort', onRunAbort);
      clearInterval(keepaliveTimer);
    }

    log.info({ chunkCount }, 'fullStream consumed');

    // Persist pending approval rows so the frontend can respond later.
    for (const approval of pendingApprovals) {
      await approvalRepository.create({
        id: approval.id,
        sessionId: approval.sessionId,
        toolCallId: approval.toolCallId,
        toolName: approval.toolName,
        input: approval.input as NewMessage['parts'],
        description: approval.description,
        signature: approval.signature,
        status: 'pending',
      });
    }

    // The `event: done` frame is emitted by executeRunInBackground after
    // responseMessages are persisted, so pending approvals are always backed
    // by an assistant tool-call row in SQLite when the user responds.
    const doneReason =
      pendingApprovals.length > 0
        ? 'awaiting-approval'
        : streamState.hadError
          ? 'error'
          : 'complete';

    return {
      responseMessages: result.responseMessages as PromiseLike<ModelMessage[]>,
      emittedFiles,
      doneReason,
      pendingCount: pendingApprovals.length,
      totalUsage,
      modelId,
    };
  }

  private async handleStreamPart(
    part: TextStreamPart<Record<string, Tool>>,
    sessionId: string,
    pendingApprovals: Array<{
      id: string;
      sessionId: string;
      toolCallId: string;
      toolName: string;
      input: unknown;
      description: string;
      signature?: string;
    }>,
    emittedFiles: Array<{ id: string; mediaType: string }>,
    streamState: StreamState,
    emitStatus: (status: { phase: string; message: string; toolName?: string }) => void,
  ): Promise<void> {
    if (part.type === 'text-delta') {
      streamState.lastStatus = undefined;
      streamState.emittedThinking = false;
      log.trace({ text: part.text, hasSpace: part.text.includes(' ') }, 'text-delta');
      this.runManager.emitFrame(sessionId, 'message', part.text);
      return;
    }

    if (part.type === 'reasoning-start') {
      streamState.emittedThinking = true;
      emitStatus({ phase: 'thinking', message: 'Pensando...' });
      return;
    }

    if (part.type === 'reasoning-delta') {
      if (!streamState.emittedThinking) {
        streamState.emittedThinking = true;
        emitStatus({ phase: 'thinking', message: 'Pensando...' });
      }
      return;
    }

    if (part.type === 'tool-input-start') {
      emitStatus({
        phase: 'tool',
        toolName: part.toolName,
        message: describeToolActivity(part.toolName, 'preparing'),
      });
      return;
    }

    if (part.type === 'tool-call') {
      emitStatus({
        phase: 'tool',
        toolName: part.toolName,
        message: describeToolActivity(part.toolName, 'running'),
      });
      return;
    }

    if (part.type === 'tool-error') {
      log.warn({ tool: part.toolName, error: part.error }, 'tool error part');
      emitStatus({ phase: 'thinking', message: 'Procesando error de herramienta...' });
      return;
    }

    if (part.type === 'error') {
      log.error({ err: part.error, sessionId }, 'provider stream error part');
      streamState.hadError = true;
      this.runManager.emitFrame(sessionId, 'error', {
        message: formatSafeStreamError(part.error),
      });
      return;
    }

    if (part.type === 'file') {
      const { fileStore, fileRepository } = this.options;
      const id = randomUUID();
      const generated = part.file;
      // Prefer the raw bytes when available; fall back to base64.
      const binary = generated.uint8Array?.length
        ? Buffer.from(generated.uint8Array)
        : Buffer.from(generated.base64, 'base64');

      try {
        await fileStore?.writeFile(sessionId, id, binary);
        await fileRepository?.create({
          id,
          sessionId,
          mediaType: generated.mediaType,
          size: binary.byteLength,
        });
      } catch (err) {
        // A failed persist must not kill the whole stream: log and skip
        // the event so the client still receives the rest of the text.
        log.error({ err, sessionId }, 'failed to persist generated file, skipping');
        return;
      }

      emittedFiles.push({ id, mediaType: generated.mediaType });

      this.runManager.emitFrame(sessionId, 'file', {
        id,
        mediaType: generated.mediaType,
        url: `/api/v1/files/${id}`,
      });
      return;
    }

    if (part.type === 'tool-approval-request') {
      const { approvalId, toolCall, signature, isAutomatic } = part;

      // Auto-approved tools (read-only / explicitly allowed) still emit a
      // tool-approval-request from the SDK with isAutomatic: true. We must
      // not forward those to the UI or persist them as pending approvals.
      if (isAutomatic) {
        log.debug(
          { approvalId, tool: toolCall.toolName },
          'skipping automatic tool approval request',
        );
        return;
      }

      const description = `Navi quiere ejecutar '${toolCall.toolName}'`;

      const payload = {
        approvalId,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: toolCall.input,
        description,
        signature,
      };

      this.runManager.emitFrame(sessionId, 'tool-approval-request', payload);

      pendingApprovals.push({
        id: approvalId,
        sessionId,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: toolCall.input,
        description,
        signature,
      });

      log.info(
        { approvalId, tool: toolCall.toolName, input: toolCall.input },
        'tool approval requested',
      );
      return;
    }

    if (part.type === 'tool-result') {
      this.runManager.emitFrame(sessionId, 'tool-result', {
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        output: part.output,
      });
      emitStatus({ phase: 'thinking', message: 'Procesando resultado...' });
      return;
    }

    if (part.type === 'tool-output-denied') {
      this.runManager.emitFrame(sessionId, 'tool-output-denied', {
        toolCallId: part.toolCallId,
      });
      return;
    }

    // Other part types (sources, step events, etc.) are ignored in the SSE
    // contract for the MVP.
  }

  private async persistResponseMessages(
    sessionId: string,
    responseMessages: ModelMessage[],
    emittedFiles: Array<{ id: string; mediaType: string }> = [],
  ): Promise<void> {
    const { messageRepository } = this.options;

    // Generated files belong to the final assistant output. Attach the file
    // parts only to the LAST assistant message in the response; earlier
    // assistant messages are intermediate steps (e.g. tool-call-only turns).
    const lastAssistantIndex = responseMessages.map((m) => m.role).lastIndexOf('assistant');
    const fileParts = emittedFiles.map((f) => ({
      type: 'file' as const,
      id: f.id,
      mediaType: f.mediaType,
    }));
    let persistedAssistant = false;

    for (const [index, msg] of responseMessages.entries()) {
      const id = randomUUID();

      if (msg.role === 'assistant') {
        persistedAssistant = true;
        const parts = Array.isArray(msg.content) ? msg.content : undefined;
        const text = typeof msg.content === 'string' ? msg.content : extractText(parts);
        const toolCalls = parts?.filter((p) => p.type === 'tool-call');
        const finalParts =
          index === lastAssistantIndex && fileParts.length > 0
            ? [...(parts ?? []), ...fileParts]
            : parts;

        await messageRepository.create({
          id,
          sessionId,
          role: 'assistant',
          content: text,
          parts: finalParts as unknown as NewMessage['parts'],
          toolCalls: toolCalls as unknown as NewMessage['toolCalls'],
        });

        log.debug(
          { messageId: id, role: msg.role, textLength: text.length },
          'persisted assistant message',
        );
        continue;
      }

      if (msg.role === 'tool') {
        const parts = Array.isArray(msg.content)
          ? normalizeToolPartOutputs(msg.content)
          : undefined;
        const text =
          typeof msg.content === 'string' ? msg.content : JSON.stringify(parts ?? msg.content);

        await messageRepository.create({
          id,
          sessionId,
          role: 'tool',
          content: text,
          parts: parts as unknown as NewMessage['parts'],
        });

        log.debug({ messageId: id, role: msg.role }, 'persisted tool message');
        continue;
      }

      log.warn({ role: msg.role }, 'unexpected response message role, skipping persistence');
    }

    if (persistedAssistant) {
      await this.options.sessionRepository.update(sessionId, {
        lastAssistantMessageAt: new Date(),
      });
    }
  }

  private async buildMessages(history: Message[]): Promise<ModelMessage[]> {
    const mapped = await Promise.all(
      history.map(async (message): Promise<ModelMessage | undefined> => {
        if (message.role === 'user') {
          const fileParts = Array.isArray(message.parts)
            ? message.parts.filter(
                (
                  part,
                ): part is {
                  type: 'file';
                  id: string;
                  mediaType: string;
                } =>
                  Boolean(
                    part &&
                    typeof part === 'object' &&
                    (part as { type?: unknown }).type === 'file' &&
                    typeof (part as { id?: unknown }).id === 'string' &&
                    typeof (part as { mediaType?: unknown }).mediaType === 'string',
                  ),
              )
            : [];

          if (fileParts.length > 0) {
            const loadedImages: Array<{ buffer: Buffer; mediaType: string }> = [];
            const { fileStore } = this.options;
            if (fileStore) {
              for (const file of fileParts) {
                try {
                  const buffer = await fileStore.readFile(file.id);
                  loadedImages.push({ buffer, mediaType: file.mediaType });
                } catch (err) {
                  log.warn(
                    { err, messageId: message.id, fileId: file.id },
                    'failed to load attached image, skipping',
                  );
                }
              }
            } else {
              log.warn(
                { messageId: message.id },
                'attached images present but fileStore is not configured',
              );
            }

            if (loadedImages.length > 0) {
              return {
                role: 'user',
                content: [
                  ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
                  ...loadedImages.map((img) => ({
                    type: 'image' as const,
                    image: img.buffer,
                    mediaType: img.mediaType,
                  })),
                ],
              } as ModelMessage;
            }
          }

          return { role: 'user', content: message.content };
        }

        // System messages are not allowed in the messages array in ai SDK v7+.
        // They are combined into the instructions/system prompt in buildContext.
        if (message.role === 'system') {
          return undefined;
        }

        // Use structured parts when available; fall back to the legacy
        // text column for rows created before HITL.
        if (message.parts) {
          if (message.role === 'assistant') {
            return { role: 'assistant', content: message.parts as never };
          }
          if (message.role === 'tool') {
            const parts = Array.isArray(message.parts)
              ? normalizeToolPartOutputs(message.parts)
              : message.parts;
            return { role: 'tool', content: parts as never };
          }
        }

        if (message.role === 'assistant') {
          return { role: 'assistant', content: message.content };
        }

        // Legacy tool rows without structured parts: try to parse the
        // content as JSON parts; otherwise drop them from the history
        // because a tool message cannot contain plain text.
        const parsed = parseToolContentParts(message.content);
        if (parsed) {
          return { role: 'tool', content: normalizeToolPartOutputs(parsed) as never };
        }

        log.warn({ messageId: message.id }, 'dropping legacy tool message without parseable parts');
        return undefined;
      }),
    );
    return mapped.filter((m): m is ModelMessage => m !== undefined);
  }
}

function normalizeToolPartOutputs(parts: unknown[]): unknown[] {
  return parts.map((part) => {
    if (
      part &&
      typeof part === 'object' &&
      !Array.isArray(part) &&
      (part as { type?: unknown }).type === 'tool-result' &&
      'output' in part
    ) {
      return {
        ...part,
        output: normalizeToolResultOutput((part as { output: unknown }).output),
      };
    }
    return part;
  });
}

function parseToolContentParts(content: string): unknown[] | undefined {
  try {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // not JSON
  }
  return undefined;
}

function extractText(parts: unknown[] | undefined): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter(
      (p): p is { type: 'text'; text: string } =>
        typeof p === 'object' &&
        p !== null &&
        'type' in p &&
        (p as { type: string }).type === 'text' &&
        'text' in p &&
        typeof (p as { text: unknown }).text === 'string',
    )
    .map((p) => p.text)
    .join('');
}
