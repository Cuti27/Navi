import { describe, it, expect, vi } from 'vitest';
import {
  SessionRunManager,
  RunConflictError,
  QueueLimitError,
  MAX_QUEUED_MESSAGES,
  type SessionStatusEvent,
} from '../session-run-manager.js';

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  return output;
}

describe('SessionRunManager', () => {
  it('cancelling a subscriber does not abort the run', async () => {
    const manager = new SessionRunManager();
    const run = manager.startRun('session-1');
    const stream = manager.subscribe('session-1');
    const reader = stream.getReader();

    await reader.cancel();

    expect(run.abortController.signal.aborted).toBe(false);
    expect(manager.getActiveRun('session-1')).not.toBeNull();
    // Emitting after the subscriber left must not throw.
    manager.emitFrame('session-1', 'message', 'sigue');
    expect(manager.getActiveRun('session-1')?.accumulatedText).toBe('sigue');
  });

  it('replays snapshot state and delivers live frames until done', async () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');

    manager.emitFrame('session-1', 'message', 'Hola ');
    manager.emitFrame('session-1', 'status', { phase: 'tool', message: 'Ejecutando tool...' });
    manager.emitFrame('session-1', 'tool-result', {
      toolCallId: 'call-1',
      toolName: 'test_tool',
      output: { ok: true },
    });
    manager.emitFrame('session-1', 'file', {
      id: 'file-1',
      mediaType: 'image/png',
      url: '/api/v1/files/file-1',
    });

    const stream = manager.subscribe('session-1');
    manager.emitFrame('session-1', 'message', 'mundo');
    manager.finishRun('session-1', 'complete', 0);

    const output = await readStream(stream);
    expect(output).toContain('event: tool-result');
    expect(output).toContain('"toolCallId":"call-1"');
    expect(output).toContain('event: file');
    expect(output).toContain('"id":"file-1"');
    expect(output).toContain('data: "Hola "');
    expect(output).toContain('event: status');
    expect(output).toContain('"message":"Ejecutando tool..."');
    expect(output).toContain('data: "mundo"');
    expect(output).toContain('"reason":"complete"');

    expect(output.indexOf('event: tool-result')).toBeLessThan(output.indexOf('event: file'));
    expect(output.indexOf('event: file')).toBeLessThan(output.indexOf('data: "Hola "'));
    expect(output.indexOf('data: "Hola "')).toBeLessThan(output.indexOf('event: status'));
    expect(output.indexOf('event: status')).toBeLessThan(output.indexOf('data: "mundo"'));
    expect(output.indexOf('data: "mundo"')).toBeLessThan(output.indexOf('event: done'));
  });

  it('returns a completed done frame when subscribing without an active run', async () => {
    const manager = new SessionRunManager();
    const output = await readStream(manager.subscribe('missing-session'));
    expect(output).toBe('event: done\ndata: {"reason":"complete","pendingCount":0}\n\n');
  });

  it('cancelRun aborts the run and allows finishing as cancelled', async () => {
    const manager = new SessionRunManager();
    const run = manager.startRun('session-1');
    const stream = manager.subscribe('session-1');

    expect(manager.cancelRun('session-1')).toBe(true);
    expect(run.abortController.signal.aborted).toBe(true);
    expect(run.abortController.signal.reason).toBe('user_cancelled');

    manager.finishRun('session-1', 'cancelled', 0);
    const output = await readStream(stream);
    expect(output).toContain('"reason":"cancelled"');
    expect(manager.getActiveRun('session-1')).toBeNull();
    expect(manager.cancelRun('session-1')).toBe(false);
  });

  it('rejects a second active run for the same session with 409', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');

    let error: unknown;
    try {
      manager.startRun('session-1');
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(RunConflictError);
    expect((error as RunConflictError).status).toBe(409);
  });

  it('notifies global listeners on state transitions and supports unsubscribing', () => {
    const manager = new SessionRunManager();
    const events: SessionStatusEvent[] = [];
    const unsubscribe = manager.subscribeGlobalEvents((ev) => events.push(ev));

    manager.startRun('session-1');
    manager.emitFrame('session-1', 'status', { phase: 'tool', message: 'Usando herramienta...' });
    manager.emitFrame('session-1', 'tool-approval-request', {
      approvalId: 'approval-1',
      toolCallId: 'call-1',
      toolName: 'test_tool',
      input: {},
      description: "Navi quiere ejecutar 'test_tool'",
    });
    manager.emitFrame('session-1', 'error', { message: 'fallo' });
    manager.finishRun('session-1', 'complete', 0);

    expect(events.map((ev) => ev.runState)).toEqual([
      'thinking',
      'tool-calling',
      'awaiting-approval',
      'error',
      'idle',
    ]);
    expect(events[0]).toEqual({
      sessionId: 'session-1',
      runState: 'thinking',
      statusMessage: 'Pensando...',
    });
    expect(events[1]?.statusMessage).toBe('Usando herramienta...');

    unsubscribe();
    const before = events.length;
    manager.startRun('session-2');
    expect(events).toHaveLength(before);
  });

  it('updates notifyOnFinish only for active runs and exposes defensive snapshots', () => {
    const manager = new SessionRunManager();
    expect(manager.setNotifyOnFinish('session-1', true)).toEqual({
      active: false,
      notifyOnFinish: false,
    });

    manager.startRun('session-1');
    expect(manager.setNotifyOnFinish('session-1', true)).toEqual({
      active: true,
      notifyOnFinish: true,
    });

    const snapshot = manager.getActiveRun('session-1');
    expect(snapshot?.notifyOnFinish).toBe(true);
    snapshot!.files.push({ id: 'mutated', mediaType: 'image/png', url: '/x' });
    expect(manager.getActiveRun('session-1')?.files).toEqual([]);

    const states = manager.getSessionStates();
    expect(states.get('session-1')).toEqual({
      state: 'thinking',
      statusMessage: 'Pensando...',
    });

    const finishSpy = vi.fn();
    manager.subscribeGlobalEvents(finishSpy);
    const finished = manager.finishRun('session-1', 'awaiting-approval', 2);
    expect(finished.notifyOnFinish).toBe(true);
    expect(finishSpy).toHaveBeenCalledWith({
      sessionId: 'session-1',
      runState: 'awaiting-approval',
      statusMessage: null,
    });
  });

  it('enqueueMessage keeps FIFO order, enforces the limit and updates the snapshot', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');

    const first = manager.enqueueMessage('session-1', {
      message: 'uno',
      attachmentIds: ['file-1'],
    });
    const second = manager.enqueueMessage('session-1', { message: 'dos' });

    expect(manager.getQueue('session-1').map((item) => item.message)).toEqual(['uno', 'dos']);
    expect(manager.getQueue('session-1')[0]?.attachmentIds).toEqual(['file-1']);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(2);
    expect(manager.getActiveRun('session-1')?.queuedMessages?.map((item) => item.id)).toEqual([
      first.id,
      second.id,
    ]);

    const snapshot = manager.getActiveRun('session-1')!;
    snapshot.queuedMessages?.push({
      id: 'mutated',
      message: 'mutated',
      attachmentIds: [],
      enqueuedAt: new Date().toISOString(),
    });
    snapshot.queuedMessages![0]!.attachmentIds.push('mutated');
    expect(manager.getQueue('session-1')[0]?.attachmentIds).toEqual(['file-1']);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(2);

    for (let i = 2; i < MAX_QUEUED_MESSAGES; i++) {
      manager.enqueueMessage('session-1', { message: `msg-${i}` });
    }
    expect(manager.getQueue('session-1')).toHaveLength(MAX_QUEUED_MESSAGES);

    let error: unknown;
    try {
      manager.enqueueMessage('session-1', { message: 'overflow' });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(QueueLimitError);
    expect((error as QueueLimitError).status).toBe(429);
    expect(manager.getQueue('session-1')).toHaveLength(MAX_QUEUED_MESSAGES);
  });

  it('shiftQueue, removeQueuedMessage and clearQueue maintain the queue and snapshot', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');
    const first = manager.enqueueMessage('session-1', { message: 'uno' });
    const second = manager.enqueueMessage('session-1', { message: 'dos' });
    const third = manager.enqueueMessage('session-1', { message: 'tres' });

    expect(manager.removeQueuedMessage('session-1', 'missing')).toBe(false);
    expect(manager.removeQueuedMessage('session-1', second.id)).toBe(true);
    expect(manager.getQueue('session-1').map((item) => item.id)).toEqual([first.id, third.id]);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(2);

    const shifted = manager.shiftQueue('session-1');
    expect(shifted?.id).toBe(first.id);
    expect(manager.getQueue('session-1').map((item) => item.id)).toEqual([third.id]);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(1);

    expect(manager.clearQueue('session-1')).toBe(1);
    expect(manager.getQueue('session-1')).toEqual([]);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(0);
    expect(manager.clearQueue('session-1')).toBe(0);
    expect(manager.shiftQueue('session-1')).toBeUndefined();
  });

  it('requestRedirect prioritizes the front, emits redirecting and aborts the run', async () => {
    const manager = new SessionRunManager();
    expect(manager.requestRedirect('missing', { message: 'x' })).toBeNull();

    const run = manager.startRun('session-1');
    manager.enqueueMessage('session-1', { message: 'normal' });
    const stream = manager.subscribe('session-1');

    const redirected = manager.requestRedirect('session-1', {
      message: 'ahora',
      attachmentIds: ['f'],
    });
    expect(redirected).not.toBeNull();
    expect(manager.getQueue('session-1').map((item) => item.message)).toEqual(['ahora', 'normal']);
    expect(run.abortController.signal.aborted).toBe(true);
    expect(run.abortController.signal.reason).toBe('user_redirected');
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(2);

    manager.finishRun('session-1', 'cancelled', 0);
    const output = await readStream(stream);
    expect(output).toContain('event: queue-updated');
    expect(output).toContain('event: redirecting');
    expect(output).toContain(`"messageId":"${redirected!.id}"`);
    expect(output).toContain('"message":"ahora"');
  });

  it('requestRedirect bypasses MAX_QUEUED_MESSAGES when the queue is full', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');
    for (let i = 0; i < MAX_QUEUED_MESSAGES; i++) {
      manager.enqueueMessage('session-1', { message: `msg-${i}` });
    }
    const redirected = manager.requestRedirect('session-1', { message: 'prioridad' });
    expect(redirected?.message).toBe('prioridad');
    expect(manager.getQueue('session-1')).toHaveLength(MAX_QUEUED_MESSAGES + 1);
    expect(manager.getQueue('session-1')[0]?.message).toBe('prioridad');
  });

  it('resetAbortForNextTurn installs a fresh controller and resets thinking state', () => {
    const manager = new SessionRunManager();
    expect(manager.resetAbortForNextTurn('missing')).toBeNull();

    const run = manager.startRun('session-1');
    manager.emitFrame('session-1', 'status', { phase: 'tool', message: 'Ejecutando...' });
    const events: SessionStatusEvent[] = [];
    manager.subscribeGlobalEvents((ev) => events.push(ev));

    const originalController = run.abortController;
    const nextController = manager.resetAbortForNextTurn('session-1');
    expect(nextController).not.toBeNull();
    expect(nextController).not.toBe(originalController);
    expect(run.abortController).toBe(nextController);
    expect(nextController!.signal.aborted).toBe(false);
    expect(manager.getActiveRun('session-1')?.state).toBe('thinking');
    expect(manager.getActiveRun('session-1')?.statusMessage).toBe('Pensando...');
    expect(events.at(-1)).toEqual({
      sessionId: 'session-1',
      runState: 'thinking',
      statusMessage: 'Pensando...',
    });
  });

  it('cancelRun clears the queue and aborts with user_cancelled', () => {
    const manager = new SessionRunManager();
    const run = manager.startRun('session-1');
    manager.enqueueMessage('session-1', { message: 'uno' });
    manager.enqueueMessage('session-1', { message: 'dos' });

    expect(manager.cancelRun('session-1')).toBe(true);
    expect(manager.getQueue('session-1')).toEqual([]);
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(0);
    expect(run.abortController.signal.aborted).toBe(true);
    expect(run.abortController.signal.reason).toBe('user_cancelled');
  });

  it('subscribe replay emits queue-updated when the queue has items', async () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');
    manager.enqueueMessage('session-1', { message: 'pendiente' });

    const stream = manager.subscribe('session-1', { replay: true });
    manager.finishRun('session-1', 'complete', 0);
    const output = await readStream(stream);
    expect(output).toContain('event: queue-updated');
    const frame = output.split('\n\n').find((item) => item.startsWith('event: queue-updated'));
    const data = JSON.parse(
      frame!
        .split('\n')
        .find((line) => line.startsWith('data: '))!
        .slice(6),
    );
    expect(data).toMatchObject({ count: 1 });
    expect(data.items[0].message).toBe('pendiente');
  });

  it('finishRun preserves the queue for awaiting-approval and clears it otherwise', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');
    manager.enqueueMessage('session-1', { message: 'pendiente' });
    manager.finishRun('session-1', 'awaiting-approval', 1);
    expect(manager.getQueue('session-1')).toHaveLength(1);

    manager.startRun('session-1');
    expect(manager.getActiveRun('session-1')?.queuedCount).toBe(1);
    manager.finishRun('session-1', 'complete', 0);
    expect(manager.getQueue('session-1')).toEqual([]);
  });
});
