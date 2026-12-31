import { randomUUID } from 'node:crypto';

export type SessionRunState = 'idle' | 'thinking' | 'tool-calling' | 'awaiting-approval' | 'error';

export type DoneReason = 'complete' | 'awaiting-approval' | 'error' | 'cancelled';

export const MAX_QUEUED_MESSAGES = 10;

export interface QueuedMessage {
  id: string;
  message: string;
  attachmentIds: string[];
  enqueuedAt: string;
}

export class QueueLimitError extends Error {
  readonly status = 429;

  constructor(message = 'La cola de mensajes está llena') {
    super(message);
    this.name = 'QueueLimitError';
  }
}

export interface ActiveRunSnapshot {
  runId: string;
  sessionId: string;
  state: SessionRunState;
  statusMessage: string | null;
  startedAt: string;
  notifyOnFinish: boolean;
  accumulatedText: string;
  toolResults: Array<{ toolCallId: string; toolName: string; output: unknown }>;
  files: Array<{ id: string; mediaType: string; url: string }>;
  pendingApprovals: Array<{
    approvalId: string;
    toolCallId: string;
    toolName: string;
    input: unknown;
    description: string;
    signature?: string;
  }>;
  queuedCount?: number;
  queuedMessages?: QueuedMessage[];
}

export interface SessionStatusEvent {
  sessionId: string;
  runState: SessionRunState;
  statusMessage: string | null;
}

export class RunConflictError extends Error {
  readonly status = 409;

  constructor(message = 'La sesión ya tiene una respuesta en curso') {
    super(message);
    this.name = 'RunConflictError';
  }
}

export interface ActiveRun {
  runId: string;
  sessionId: string;
  abortController: AbortController;
  snapshot: ActiveRunSnapshot;
}

type SubscriberController = ReadableStreamDefaultController<Uint8Array>;

const encoder = new TextEncoder();

function frameForEvent(event: string, data: unknown): string {
  if (event === 'message') {
    return `data: ${JSON.stringify(data)}\n\n`;
  }
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Tracks background chat runs independently from the HTTP connection that
 * started them. A client disconnecting only removes its SSE subscriber; the
 * run keeps going until completion, approval pause, error or explicit cancel.
 */
export class SessionRunManager {
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly subscribers = new Map<string, Set<SubscriberController>>();
  private readonly globalListeners = new Set<(ev: SessionStatusEvent) => void>();
  private readonly sessionStates = new Map<
    string,
    { state: SessionRunState; statusMessage: string | null }
  >();
  private readonly queues = new Map<string, QueuedMessage[]>();

  startRun(sessionId: string): ActiveRun {
    if (this.activeRuns.has(sessionId)) {
      throw new RunConflictError();
    }

    const runId = randomUUID();
    const existingQueue = this.getQueue(sessionId);
    const snapshot: ActiveRunSnapshot = {
      runId,
      sessionId,
      state: 'thinking',
      statusMessage: 'Pensando...',
      startedAt: new Date().toISOString(),
      notifyOnFinish: false,
      accumulatedText: '',
      toolResults: [],
      files: [],
      pendingApprovals: [],
      queuedCount: existingQueue.length,
      queuedMessages: existingQueue,
    };
    const run: ActiveRun = {
      runId,
      sessionId,
      abortController: new AbortController(),
      snapshot,
    };

    this.activeRuns.set(sessionId, run);
    this.updateSessionState(sessionId, 'thinking', 'Pensando...');
    return run;
  }

  emitFrame(sessionId: string, event: string, data: unknown): void {
    const run = this.activeRuns.get(sessionId);
    if (!run) return;

    const snapshot = run.snapshot;
    let notifyStateChange = false;

    if (event === 'message') {
      snapshot.accumulatedText += typeof data === 'string' ? data : String(data ?? '');
    } else if (event === 'status') {
      const payload = (data ?? {}) as { phase?: unknown; message?: unknown };
      const nextState: SessionRunState = payload.phase === 'tool' ? 'tool-calling' : 'thinking';
      const nextMessage = typeof payload.message === 'string' ? payload.message : null;
      if (snapshot.state !== nextState || snapshot.statusMessage !== nextMessage) {
        snapshot.state = nextState;
        snapshot.statusMessage = nextMessage;
        notifyStateChange = true;
      }
    } else if (event === 'tool-result') {
      const payload = data as { toolCallId: string; toolName: string; output: unknown };
      snapshot.toolResults.push({
        toolCallId: payload.toolCallId,
        toolName: payload.toolName,
        output: payload.output,
      });
    } else if (event === 'file') {
      const payload = data as { id: string; mediaType: string; url: string };
      snapshot.files.push({
        id: payload.id,
        mediaType: payload.mediaType,
        url: payload.url,
      });
    } else if (event === 'tool-approval-request') {
      const payload = data as {
        approvalId: string;
        toolCallId: string;
        toolName: string;
        input: unknown;
        description: string;
        signature?: string;
      };
      snapshot.pendingApprovals.push({
        approvalId: payload.approvalId,
        toolCallId: payload.toolCallId,
        toolName: payload.toolName,
        input: payload.input,
        description: payload.description,
        ...(payload.signature !== undefined ? { signature: payload.signature } : {}),
      });
      if (snapshot.state !== 'awaiting-approval') {
        snapshot.state = 'awaiting-approval';
        notifyStateChange = true;
      }
    } else if (event === 'error') {
      if (snapshot.state !== 'error') {
        snapshot.state = 'error';
        notifyStateChange = true;
      }
    }

    if (notifyStateChange) {
      this.updateSessionState(sessionId, snapshot.state, snapshot.statusMessage);
    }

    this.enqueueToSubscribers(sessionId, encoder.encode(frameForEvent(event, data)));
  }

  emitRaw(sessionId: string, rawSse: string): void {
    this.enqueueToSubscribers(sessionId, encoder.encode(rawSse));
  }

  subscribe(sessionId: string, options: { replay?: boolean } = {}): ReadableStream<Uint8Array> {
    const run = this.activeRuns.get(sessionId);

    if (!run) {
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('event: done\ndata: {"reason":"complete","pendingCount":0}\n\n'),
          );
          controller.close();
        },
      });
    }

    let streamController: SubscriberController | undefined;
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        streamController = controller;
        if (options.replay !== false) {
          const snapshot = run.snapshot;
          for (const toolResult of snapshot.toolResults) {
            controller.enqueue(
              encoder.encode(`event: tool-result\ndata: ${JSON.stringify(toolResult)}\n\n`),
            );
          }
          for (const file of snapshot.files) {
            controller.enqueue(encoder.encode(`event: file\ndata: ${JSON.stringify(file)}\n\n`));
          }
          for (const approval of snapshot.pendingApprovals) {
            controller.enqueue(
              encoder.encode(`event: tool-approval-request\ndata: ${JSON.stringify(approval)}\n\n`),
            );
          }
          const queued = this.getQueue(sessionId);
          if (queued.length > 0) {
            controller.enqueue(
              encoder.encode(
                `event: queue-updated\ndata: ${JSON.stringify({
                  count: queued.length,
                  items: queued,
                })}\n\n`,
              ),
            );
          }
          if (snapshot.accumulatedText.length > 0) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(snapshot.accumulatedText)}\n\n`),
            );
          }
          if (snapshot.statusMessage !== null) {
            const phase = snapshot.state === 'tool-calling' ? 'tool' : 'thinking';
            controller.enqueue(
              encoder.encode(
                `event: status\ndata: ${JSON.stringify({
                  phase,
                  message: snapshot.statusMessage,
                })}\n\n`,
              ),
            );
          }
        }

        let set = this.subscribers.get(sessionId);
        if (!set) {
          set = new Set<SubscriberController>();
          this.subscribers.set(sessionId, set);
        }
        set.add(controller);
      },
      cancel: () => {
        // Disconnecting a subscriber must NEVER abort the background run.
        if (!streamController) return;
        const set = this.subscribers.get(sessionId);
        if (!set) return;
        set.delete(streamController);
        if (set.size === 0) this.subscribers.delete(sessionId);
      },
    });
  }

  cancelRun(sessionId: string): boolean {
    const run = this.activeRuns.get(sessionId);
    if (!run) return false;
    this.clearQueue(sessionId);
    run.abortController.abort('user_cancelled');
    return true;
  }

  enqueueMessage(
    sessionId: string,
    input: { message: string; attachmentIds?: string[] },
  ): QueuedMessage {
    const queue = this.queues.get(sessionId) ?? [];
    if (queue.length >= MAX_QUEUED_MESSAGES) {
      throw new QueueLimitError();
    }
    const item = createQueuedMessage(input);
    queue.push(item);
    this.queues.set(sessionId, queue);
    this.syncQueueSnapshot(sessionId, queue);
    this.emitQueueUpdated(sessionId, queue);
    return cloneQueuedMessage(item);
  }

  getQueue(sessionId: string): QueuedMessage[] {
    return cloneQueue(this.queues.get(sessionId) ?? []);
  }

  shiftQueue(sessionId: string): QueuedMessage | undefined {
    const queue = this.queues.get(sessionId);
    if (!queue || queue.length === 0) {
      return undefined;
    }
    const item = queue.shift();
    if (queue.length === 0) {
      this.queues.delete(sessionId);
    }
    this.syncQueueSnapshot(sessionId, queue);
    this.emitQueueUpdated(sessionId, queue);
    return item ? cloneQueuedMessage(item) : undefined;
  }

  clearQueue(sessionId: string): number {
    const queue = this.queues.get(sessionId);
    if (!queue || queue.length === 0) {
      return 0;
    }
    const removed = queue.length;
    this.queues.delete(sessionId);
    this.syncQueueSnapshot(sessionId, []);
    this.emitQueueUpdated(sessionId, []);
    return removed;
  }

  removeQueuedMessage(sessionId: string, queueId: string): boolean {
    const queue = this.queues.get(sessionId);
    if (!queue) {
      return false;
    }
    const index = queue.findIndex((item) => item.id === queueId);
    if (index === -1) {
      return false;
    }
    queue.splice(index, 1);
    if (queue.length === 0) {
      this.queues.delete(sessionId);
    }
    this.syncQueueSnapshot(sessionId, queue);
    this.emitQueueUpdated(sessionId, queue);
    return true;
  }

  /**
   * Inserts a priority message at the front of the queue and aborts the
   * current turn. Explicit redirects always take precedence and bypass
   * MAX_QUEUED_MESSAGES so a full queue can never block the user's redirect.
   */
  requestRedirect(
    sessionId: string,
    input: { message: string; attachmentIds?: string[] },
  ): QueuedMessage | null {
    const run = this.activeRuns.get(sessionId);
    if (!run) {
      return null;
    }
    const item = createQueuedMessage(input);
    const queue = this.queues.get(sessionId) ?? [];
    queue.unshift(item);
    this.queues.set(sessionId, queue);
    this.syncQueueSnapshot(sessionId, queue);
    this.emitQueueUpdated(sessionId, queue);
    this.emitFrame(sessionId, 'redirecting', {
      messageId: item.id,
      message: item.message,
    });
    run.abortController.abort('user_redirected');
    return cloneQueuedMessage(item);
  }

  resetAbortForNextTurn(sessionId: string): AbortController | null {
    const run = this.activeRuns.get(sessionId);
    if (!run) {
      return null;
    }
    const controller = new AbortController();
    run.abortController = controller;
    run.snapshot.state = 'thinking';
    run.snapshot.statusMessage = 'Pensando...';
    this.updateSessionState(sessionId, 'thinking', 'Pensando...');
    return controller;
  }

  setNotifyOnFinish(
    sessionId: string,
    enabled: boolean,
  ): { active: boolean; notifyOnFinish: boolean } {
    const run = this.activeRuns.get(sessionId);
    if (!run) {
      return { active: false, notifyOnFinish: false };
    }
    run.snapshot.notifyOnFinish = enabled;
    return { active: true, notifyOnFinish: enabled };
  }

  finishRun(
    sessionId: string,
    doneReason: DoneReason,
    pendingCount: number,
  ): { notifyOnFinish: boolean; accumulatedText: string } {
    const run = this.activeRuns.get(sessionId);
    const notifyOnFinish = run?.snapshot.notifyOnFinish ?? false;
    const accumulatedText = run?.snapshot.accumulatedText ?? '';

    const doneFrame = encoder.encode(
      `event: done\ndata: ${JSON.stringify({ reason: doneReason, pendingCount })}\n\n`,
    );
    const subscribers = this.subscribers.get(sessionId);
    if (subscribers) {
      for (const controller of subscribers) {
        try {
          controller.enqueue(doneFrame);
        } catch {
          // subscriber already closed
        }
        try {
          controller.close();
        } catch {
          // subscriber already closed
        }
      }
      this.subscribers.delete(sessionId);
    }

    this.activeRuns.delete(sessionId);
    // Preserve queued messages when the run pauses for approval so they can be
    // drained after the user answers. Any other terminal state discards stale
    // queue entries.
    if (doneReason !== 'awaiting-approval') {
      this.queues.delete(sessionId);
    }

    const finalState: SessionRunState =
      doneReason === 'awaiting-approval'
        ? 'awaiting-approval'
        : doneReason === 'error'
          ? 'error'
          : 'idle';

    this.sessionStates.set(sessionId, { state: finalState, statusMessage: null });
    this.notifyGlobalListeners({ sessionId, runState: finalState, statusMessage: null });

    return { notifyOnFinish, accumulatedText };
  }

  getActiveRun(sessionId: string): ActiveRunSnapshot | null {
    const run = this.activeRuns.get(sessionId);
    if (!run) return null;
    return cloneSnapshot(run.snapshot);
  }

  getSessionStates(): Map<string, { state: SessionRunState; statusMessage: string | null }> {
    const copies = new Map<string, { state: SessionRunState; statusMessage: string | null }>();
    for (const [sessionId, value] of this.sessionStates) {
      copies.set(sessionId, { ...value });
    }
    return copies;
  }

  subscribeGlobalEvents(listener: (ev: SessionStatusEvent) => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  private enqueueToSubscribers(sessionId: string, chunk: Uint8Array): void {
    const set = this.subscribers.get(sessionId);
    if (!set) return;
    for (const controller of set) {
      try {
        controller.enqueue(chunk);
      } catch {
        set.delete(controller);
      }
    }
    if (set.size === 0) this.subscribers.delete(sessionId);
  }

  private updateSessionState(
    sessionId: string,
    state: SessionRunState,
    statusMessage: string | null,
  ): void {
    const previous = this.sessionStates.get(sessionId);
    if (previous && previous.state === state && previous.statusMessage === statusMessage) {
      return;
    }
    this.sessionStates.set(sessionId, { state, statusMessage });
    this.notifyGlobalListeners({ sessionId, runState: state, statusMessage });
  }

  private notifyGlobalListeners(event: SessionStatusEvent): void {
    for (const listener of this.globalListeners) {
      try {
        listener(event);
      } catch {
        // A faulty listener must never break run progress.
      }
    }
  }

  private syncQueueSnapshot(sessionId: string, queue: QueuedMessage[]): void {
    const run = this.activeRuns.get(sessionId);
    if (!run) return;
    const copy = cloneQueue(queue);
    run.snapshot.queuedCount = copy.length;
    run.snapshot.queuedMessages = copy;
  }

  private emitQueueUpdated(sessionId: string, queue: QueuedMessage[]): void {
    const items = cloneQueue(queue);
    this.emitFrame(sessionId, 'queue-updated', { count: items.length, items });
  }
}

function createQueuedMessage(input: { message: string; attachmentIds?: string[] }): QueuedMessage {
  return {
    id: randomUUID(),
    message: input.message,
    attachmentIds: [...(input.attachmentIds ?? [])],
    enqueuedAt: new Date().toISOString(),
  };
}

function cloneQueuedMessage(item: QueuedMessage): QueuedMessage {
  return { ...item, attachmentIds: [...item.attachmentIds] };
}

function cloneQueue(queue: QueuedMessage[]): QueuedMessage[] {
  return queue.map(cloneQueuedMessage);
}

function cloneSnapshot(snapshot: ActiveRunSnapshot): ActiveRunSnapshot {
  return {
    ...snapshot,
    toolResults: snapshot.toolResults.map((item) => ({ ...item })),
    files: snapshot.files.map((item) => ({ ...item })),
    pendingApprovals: snapshot.pendingApprovals.map((item) => ({ ...item })),
    ...(snapshot.queuedMessages !== undefined
      ? { queuedMessages: cloneQueue(snapshot.queuedMessages) }
      : {}),
  };
}
